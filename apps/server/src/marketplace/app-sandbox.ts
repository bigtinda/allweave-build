import { createServer, type Server } from "node:http";
import type { McpAppView } from "../../../shared/src/marketplace.ts";
import { HttpError } from "../security.ts";

const proxy = `<!doctype html><html><head><meta charset="utf-8"><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}</style></head><body><script>
const inner=document.createElement("iframe");inner.sandbox="allow-scripts allow-same-origin";document.body.append(inner);
const expected=new URL(location.href).searchParams.get("host");
window.addEventListener("message",event=>{
 if(event.source===parent&&event.origin===expected){
  if(event.data?.method==="ui/notifications/sandbox-resource-ready"){
   if(typeof event.data.params?.html==="string")inner.srcdoc=event.data.params.html;
  }else inner.contentWindow?.postMessage(event.data,"*");
 }else if(event.source===inner.contentWindow&&event.origin===location.origin){
  parent.postMessage(event.data,expected);
 }
});
parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/sandbox-proxy-ready",params:{}},expected);
</script></body></html>`;

export function appSandboxCsp(csp: McpAppView["csp"], hosts: string[]): string {
	const sources = (values: string[] = []) =>
		values
			.map((value) => {
				if (!/^https:\/\/(?:\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?\/?$/iu.test(value)) {
					throw new HttpError(400, "MCP App 的 CSP 域名格式不受支持");
				}
				const host = new URL(value.replace("*.", "wildcard.")).hostname;
				if (
					host === "localhost" ||
					host.endsWith(".localhost") ||
					host.endsWith(".local") ||
					/^\d+\.\d+\.\d+\.\d+$/u.test(host)
				) {
					throw new HttpError(400, "MCP App 不能直接访问本机或 IP 地址");
				}
				return value;
			})
			.join(" ");
	const resources = sources(csp?.resourceDomains);
	const connections = sources(csp?.connectDomains);
	const frames = sources(csp?.frameDomains);
	return [
		"default-src 'none'",
		`script-src 'unsafe-inline' 'unsafe-eval' blob: ${resources}`,
		`style-src 'unsafe-inline' ${resources}`,
		`img-src data: blob: ${resources}`,
		`font-src data: ${resources}`,
		`media-src data: blob: ${resources}`,
		`connect-src ${connections || "'none'"}`,
		`frame-src 'self' ${frames}`,
		"base-uri 'none'",
		"form-action 'none'",
		"object-src 'none'",
		"worker-src blob:",
		`frame-ancestors ${hosts.join(" ")}`,
	].join("; ");
}

/** One local listener in the server process, opened only when an App is displayed. */
export class AppSandbox {
	private server?: Server;
	private starting?: Promise<number>;
	private port?: number;
	private readonly policies = new Map<string, string>();
	private readonly hosts: string[];
	constructor(hosts: string[]) {
		this.hosts = hosts;
	}

	async register(id: string, csp: McpAppView["csp"]): Promise<string> {
		const policy = appSandboxCsp(csp, this.hosts);
		const port = await this.start();
		this.policies.set(id, policy);
		return `http://127.0.0.1:${port}/${id}`;
	}
	remove(id: string): void {
		this.policies.delete(id);
	}
	private start(): Promise<number> {
		if (this.port) return Promise.resolve(this.port);
		if (this.starting) return this.starting;
		this.starting = new Promise<number>((resolve, reject) => {
			const server = createServer((request, response) => {
				const url = new URL(request.url ?? "/", "http://127.0.0.1");
				const host = url.searchParams.get("host") ?? "";
				const policy = this.policies.get(url.pathname.slice(1));
				if (
					request.method !== "GET" ||
					request.headers.host !== `127.0.0.1:${this.port}` ||
					!this.hosts.includes(host) ||
					!policy
				) {
					response.writeHead(403).end();
					return;
				}
				response.writeHead(200, {
					"Content-Type": "text/html; charset=utf-8",
					"Content-Security-Policy": policy,
					"X-Content-Type-Options": "nosniff",
					"Cache-Control": "no-store",
					"Referrer-Policy": "no-referrer",
					"Permissions-Policy": "camera=(), microphone=(), geolocation=(), clipboard-write=()",
				});
				response.end(proxy);
			});
			this.server = server;
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => {
				const address = server.address();
				if (!address || typeof address === "string") return reject(new Error("Cannot start MCP App sandbox"));
				this.port = address.port;
				resolve(address.port);
			});
		}).finally(() => {
			this.starting = undefined;
		});
		return this.starting;
	}
	async close(): Promise<void> {
		this.policies.clear();
		const server = this.server;
		this.server = undefined;
		this.port = undefined;
		if (server) {
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	}
}
