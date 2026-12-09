import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
	connectOfficialServer,
	FileOAuthProvider,
	loadMcpConfig,
	type McpServerConfig,
} from "@allweave/kernel-adapters";
import { z } from "zod";
import type { McpAppTool, McpAppView } from "../../../shared/src/marketplace.ts";
import { HttpError } from "../security.ts";
import { AppSandbox } from "./app-sandbox.ts";

type ConnectApp = (name: string, config: McpServerConfig) => Promise<AppConnection>;
interface LiveView {
	connection: AppConnection;
	view: McpAppView;
	workspace: string;
	configuration: string;
	touchedAt: number;
}
const resultSchema = z
	.object({
		content: z.array(z.record(z.string(), z.unknown())),
		structuredContent: z.record(z.string(), z.unknown()).optional(),
		isError: z.boolean().optional(),
	})
	.passthrough();
const cspSchema = z.object({
	connectDomains: z.array(z.string()).max(30).optional(),
	resourceDomains: z.array(z.string()).max(30).optional(),
	frameDomains: z.array(z.string()).max(30).optional(),
	baseUriDomains: z.array(z.string()).max(30).optional(),
});

export interface AppConnection {
	protocolClient: Pick<
		Awaited<ReturnType<typeof connectOfficialServer>>["protocolClient"],
		"listTools" | "listResources" | "readResource" | "callTool"
	>;
	close(): Promise<void>;
}

export function appResourceUri(meta: Record<string, unknown> | undefined): string | undefined {
	const ui = meta?.ui;
	const uri = ui && typeof ui === "object" && "resourceUri" in ui ? ui.resourceUri : undefined;
	return typeof uri === "string" && uri.startsWith("ui://") && uri.length <= 2048 ? uri : undefined;
}

export class McpApps {
	private readonly agentDirectory: string;
	private readonly trusted: (cwd: string) => boolean;
	private readonly connect: (name: string, config: McpServerConfig) => Promise<AppConnection>;
	private readonly sandbox: AppSandbox;
	private readonly views = new Map<string, LiveView>();
	private readonly timer: ReturnType<typeof setInterval>;

	constructor(options: {
		agentDirectory: string;
		trusted(cwd: string): boolean;
		origins: string[];
		connect?: ConnectApp;
	}) {
		this.agentDirectory = options.agentDirectory;
		this.trusted = options.trusted;
		this.sandbox = new AppSandbox(options.origins);
		this.connect =
			options.connect ??
			((name, config) =>
				connectOfficialServer(
					name,
					config,
					config.auth?.type === "oauth" && config.auth.grant === "authorization_code"
						? new FileOAuthProvider({
								serverName: name,
								directory: join(this.agentDirectory, "mcp-oauth"),
								auth: config.auth,
								onRedirect: () => {
									throw new HttpError(401, "请先在 MCP 设置中完成此服务的 OAuth 授权");
								},
							})
						: undefined,
					{ apps: true },
				));
		this.timer = setInterval(() => {
			for (const [id, view] of this.views) if (Date.now() - view.touchedAt > 15 * 60_000) void this.closeView(id);
		}, 60_000);
		this.timer.unref();
	}

	servers(cwd: string): string[] {
		return [...this.configurations(cwd).keys()];
	}

	async tools(cwd: string, server: string): Promise<McpAppTool[]> {
		const connection = await this.connect(server, this.configuration(cwd, server));
		try {
			const result = await connection.protocolClient.listTools();
			return result.tools.flatMap((tool) => {
				const resourceUri = appResourceUri(tool._meta);
				return resourceUri
					? [
							{
								server,
								name: tool.name,
								title: tool.title,
								description: tool.description,
								inputSchema: tool.inputSchema,
								resourceUri,
							},
						]
					: [];
			});
		} finally {
			await connection.close();
		}
	}

	async open(cwd: string, server: string, toolName: string, input: Record<string, unknown>): Promise<McpAppView> {
		if (this.views.size >= 8) throw new HttpError(429, "请先关闭部分交互应用");
		const configuration = this.configuration(cwd, server);
		const connection = await this.connect(server, configuration);
		const id = randomUUID();
		try {
			const tools = await connection.protocolClient.listTools();
			const tool = tools.tools.find((candidate) => candidate.name === toolName);
			const uri = tool && appResourceUri(tool._meta);
			if (!tool || !uri) throw new HttpError(400, "此工具没有 MCP App 界面");
			const resource = await connection.protocolClient.readResource({ uri });
			if (resource.contents.length !== 1) throw new HttpError(400, "MCP App 必须返回一个 HTML 资源");
			const content = resource.contents[0];
			if (content.mimeType !== "text/html;profile=mcp-app") throw new HttpError(400, "MCP App 资源类型不受支持");
			const html = "text" in content ? content.text : Buffer.from(content.blob, "base64").toString("utf8");
			if (Buffer.byteLength(html) > 4 * 1024 * 1024) throw new HttpError(413, "MCP App 界面超过 4 MB");
			const resources = await connection.protocolClient.listResources().catch(() => ({ resources: [] }));
			const ui = content._meta?.ui ?? resources.resources.find((entry) => entry.uri === uri)?._meta?.ui;
			const csp = ui && typeof ui === "object" && "csp" in ui ? cspSchema.parse(ui.csp) : undefined;
			const sandboxUrl = await this.sandbox.register(id, csp);
			const result = resultSchema.parse(
				await connection.protocolClient.callTool({ name: tool.name, arguments: input }),
			);
			const view: McpAppView = {
				id,
				tool: {
					server,
					name: tool.name,
					title: tool.title,
					description: tool.description,
					inputSchema: tool.inputSchema,
					resourceUri: uri,
				},
				html,
				input,
				result,
				csp,
				sandboxUrl,
			};
			this.views.set(id, {
				connection,
				view,
				workspace: cwd,
				configuration: JSON.stringify(configuration),
				touchedAt: Date.now(),
			});
			return view;
		} catch (error) {
			this.sandbox.remove(id);
			await connection.close();
			throw error;
		}
	}

	get(id: string): McpAppView {
		return this.live(id).view;
	}

	async call(id: string, name: string, input: Record<string, unknown>) {
		const live = this.live(id);
		const tools = await live.connection.protocolClient.listTools();
		const tool = tools.tools.find((entry) => entry.name === name);
		const ui = tool?._meta?.ui;
		if (
			!tool ||
			(ui &&
				typeof ui === "object" &&
				"visibility" in ui &&
				Array.isArray(ui.visibility) &&
				!ui.visibility.includes("app"))
		)
			throw new HttpError(403, "此工具不允许从应用界面调用");
		return resultSchema.parse(await live.connection.protocolClient.callTool({ name, arguments: input }));
	}

	async read(id: string, uri: string) {
		const live = this.live(id);
		if (uri !== live.view.tool.resourceUri) throw new HttpError(403, "应用只能读取自己的界面资源");
		return live.connection.protocolClient.readResource({ uri });
	}

	async closeView(id: string): Promise<void> {
		const live = this.views.get(id);
		this.views.delete(id);
		this.sandbox.remove(id);
		await live?.connection.close();
	}
	async reset(): Promise<void> {
		await Promise.all([...this.views.keys()].map((id) => this.closeView(id)));
	}
	async close(): Promise<void> {
		clearInterval(this.timer);
		await this.reset();
		await this.sandbox.close();
	}

	private live(id: string): LiveView {
		const live = this.views.get(id);
		if (!live) throw new HttpError(410, "交互应用已关闭或过期，请重新打开");
		if (JSON.stringify(this.configuration(live.workspace, live.view.tool.server)) !== live.configuration) {
			void this.closeView(id);
			throw new HttpError(409, "MCP 配置已变化，请重新打开应用");
		}
		live.touchedAt = Date.now();
		return live;
	}
	private configurations(cwd: string) {
		return loadMcpConfig({ agentDir: this.agentDirectory, cwd, projectTrusted: this.trusted(cwd) }).servers;
	}
	private configuration(cwd: string, server: string): McpServerConfig {
		const config = this.configurations(cwd).get(server);
		if (!config) throw new HttpError(404, "MCP 服务未启用或未受信任");
		return config;
	}
}
