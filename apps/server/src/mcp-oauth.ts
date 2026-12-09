import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import {
	FileOAuthProvider,
	type LoadedMcpConfig,
	loadMcpConfig,
	oauthRedirectPort,
	oauthStoreFile,
} from "@allweave/kernel-adapters";
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client";
import { openExternal } from "./open-external.ts";
import { HttpError } from "./security.ts";

export interface McpOAuthStatus {
	server: string;
	configured: boolean;
	grant: "authorization_code" | "client_credentials" | "bearer" | "none";
	authorized: boolean;
	pending: boolean;
	authorizationUrl?: string;
	error?: string;
}

interface PendingFlow {
	authorizationUrl?: string;
	error?: string;
	code?: string;
	finished: Promise<void>;
}

const FLOW_TIMEOUT_MS = 5 * 60_000;
const CALLBACK_PATH = "/callback";

/** One-time callback listener on the loopback port the client registered. */
function listenOnce(port: number, expectedState: () => string | undefined) {
	let server: Server | undefined;
	return new Promise<{ code: string; close(): void }>((resolve, reject) => {
		server = createServer((request, response) => {
			const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
			if (url.pathname !== CALLBACK_PATH) {
				response.statusCode = 404;
				response.end("not found");
				return;
			}
			const state = url.searchParams.get("state");
			const expected = expectedState();
			if (expected && state !== expected) {
				response.statusCode = 400;
				response.end("state mismatch");
				reject(new HttpError(400, "OAuth 回调的 state 与请求不匹配"));
				return;
			}
			const error = url.searchParams.get("error");
			if (error) {
				response.statusCode = 400;
				response.end(`authorization failed: ${error}`);
				reject(new HttpError(400, `授权失败：${error}`));
				return;
			}
			const code = url.searchParams.get("code");
			if (!code) {
				response.statusCode = 400;
				response.end("missing code");
				reject(new HttpError(400, "OAuth 回调缺少 code"));
				return;
			}
			response.setHeader("Content-Type", "text/plain; charset=utf-8");
			response.end("授权完成，可以关闭此页面。");
			resolve({ code, close: () => server?.close() });
		});
		server.once("error", (error) => reject(new HttpError(400, `无法监听回调端口 ${port}：${error.message}`)));
		server.listen(port, "127.0.0.1");
	});
}

/**
 * Interactive OAuth for MCP servers using the authorization code flow. The
 * browser is opened once; tokens are stored on disk and reused afterwards.
 */
export class McpOAuthService {
	private readonly agentDirectory: string;
	private readonly flows = new Map<string, PendingFlow>();

	constructor(options: { agentDirectory: string }) {
		this.agentDirectory = options.agentDirectory;
	}

	/** Configured MCP servers from the global agent config. */
	private config(): LoadedMcpConfig {
		return loadMcpConfig({ agentDir: this.agentDirectory, cwd: this.agentDirectory, projectTrusted: false });
	}

	status(server: string): McpOAuthStatus {
		const current = this.config().servers.get(server);
		if (!current) throw new HttpError(404, "未找到 MCP server");
		const grant = current.auth?.type === "bearer" ? "bearer" : (current.auth?.grant ?? "none");
		const flow = this.flows.get(server);
		const file = oauthStoreFile(join(this.agentDirectory, "mcp-oauth"), server);
		let authorized = false;
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8")) as { tokens?: { access_token?: string } };
			authorized = Boolean(parsed.tokens?.access_token);
		} catch {
			authorized = false;
		}
		return {
			server,
			configured: true,
			grant,
			authorized,
			pending: Boolean(flow && !flow.error && !flow.authorizationUrl),
			...(flow?.authorizationUrl ? { authorizationUrl: flow.authorizationUrl } : {}),
			...(flow?.error ? { error: flow.error } : {}),
		};
	}

	/** Starts the flow; resolves once the server has an authorization URL. */
	async authorize(server: string): Promise<{ authorizationUrl?: string }> {
		const current = this.config().servers.get(server);
		if (!current) throw new HttpError(404, "未找到 MCP server");
		if (current.auth?.type !== "oauth" || current.auth.grant !== "authorization_code") {
			throw new HttpError(400, "此 server 未配置 authorization_code 授权");
		}
		if (!current.url) throw new HttpError(400, "交互式 OAuth 只支持远程 MCP server");
		const existing = this.flows.get(server);
		if (existing) return { ...(existing.authorizationUrl ? { authorizationUrl: existing.authorizationUrl } : {}) };

		const port = oauthRedirectPort(server, current.auth);
		let providerState: string | undefined;
		const callback = listenOnce(port, () => providerState);
		const provider: FileOAuthProvider = new FileOAuthProvider({
			serverName: server,
			directory: join(this.agentDirectory, "mcp-oauth"),
			auth: current.auth,
			onRedirect: async (url) => {
				providerState = new URL(url).searchParams.get("state") ?? undefined;
				this.flows.get(server)!.authorizationUrl = url.toString();
				await openExternal(url.toString());
			},
		});
		const flow: PendingFlow = { finished: Promise.resolve() };
		this.flows.set(server, flow);

		const transport = new StreamableHTTPClientTransport(new URL(current.url), { authProvider: provider });
		const client = new Client({ name: "allweave", version: "1.2.1" });
		flow.finished = (async () => {
			const timer = setTimeout(() => {
				flow.error = "授权超时";
			}, FLOW_TIMEOUT_MS);
			try {
				try {
					await client.connect(transport);
					flow.error = "此 server 不需要交互式授权";
					return;
				} catch (error) {
					if (!(error instanceof UnauthorizedError)) {
						flow.error = error instanceof Error ? error.message : String(error);
						return;
					}
				}
				const result = await callback;
				await transport.finishAuth(result.code);
				await client.connect(transport);
			} catch (error) {
				flow.error = error instanceof Error ? error.message : String(error);
			} finally {
				clearTimeout(timer);
				callback.then((listener) => listener.close()).catch(() => {});
				await client.close().catch(() => {});
			}
		})().finally(() => {
			this.flows.delete(server);
		});

		// Give the SDK a moment to build the authorization URL before answering.
		await Promise.race([flow.finished, new Promise((resolve) => setTimeout(resolve, 1_500))]);
		if (flow.error) throw new HttpError(400, flow.error);
		return { ...(flow.authorizationUrl ? { authorizationUrl: flow.authorizationUrl } : {}) };
	}

	/** Wait for the running flow (used by tests and the status endpoint). */
	async settled(server: string): Promise<void> {
		await this.flows.get(server)?.finished;
	}
}
