import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { McpOAuthService } from "../../mcp-oauth.ts";
import type { McpTrustStore } from "../../mcp-trust.ts";
import { HttpError } from "../../security.ts";
import type { WorkspaceService } from "../../workspaces/service.ts";

export interface McpRoutesOptions {
	app: FastifyInstance;
	mcpTrust: McpTrustStore;
	oauth: McpOAuthService;
	workspaces: WorkspaceService;
	agentDirectory: string;
}

/** Fixed, reviewed presets. The command and args are server-owned; callers cannot inject commands. */
const MCP_PRESETS = {
	"browser-use": {
		command: "uvx",
		args: ["--from", "browser-use==1.0.12", "browser-use", "--cli-mcp"],
		enabled: true,
	},
} as const;

const workspaceQuery = z.object({ workspaceId: z.string().uuid() });
const serverParams = z.object({ server: z.string().trim().min(1).max(120) });
const configDocument = z.object({ mcpServers: z.record(z.string(), z.unknown()).optional() }).passthrough();

/** Project-level MCP configuration, its trust records and interactive OAuth. */
export function registerMcpRoutes(options: McpRoutesOptions): void {
	const { app, mcpTrust, oauth, workspaces, agentDirectory } = options;
	const pathOf = (workspaceId: string): string => workspaces.get(workspaceId).path;
	const presetParams = z.object({ preset: z.enum(["browser-use"]) });

	app.get("/api/mcp/project", async (request) => {
		const { workspaceId } = workspaceQuery.parse(request.query);
		return mcpTrust.status(pathOf(workspaceId));
	});
	app.post("/api/mcp/project/trust", async (request) => {
		const { workspaceId } = workspaceQuery.parse(request.body);
		return mcpTrust.trust(pathOf(workspaceId));
	});
	app.delete("/api/mcp/project/trust", async (request) => {
		const { workspaceId } = workspaceQuery.parse(request.query);
		return mcpTrust.revoke(pathOf(workspaceId));
	});
	app.get("/api/mcp/oauth/:server", async (request) => {
		const { server } = serverParams.parse(request.params);
		return oauth.status(server);
	});
	app.post("/api/mcp/oauth/:server/authorize", async (request) => {
		const { server } = serverParams.parse(request.params);
		return oauth.authorize(server);
	});
	app.post("/api/mcp/presets/:preset", async (request) => {
		const { preset } = presetParams.parse(request.params);
		const configPath = join(agentDirectory, "mcp.json");
		let document: z.infer<typeof configDocument> = {};
		try {
			document = configDocument.parse(JSON.parse(await readFile(configPath, "utf8")));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
				throw new HttpError(409, "mcp.json 不是有效的 MCP 配置；请先修复或备份该文件");
			}
		}
		const servers = document.mcpServers ?? {};
		if (servers[preset]) return { added: false, server: preset };
		servers[preset] = MCP_PRESETS[preset];
		document.mcpServers = servers;
		await mkdir(agentDirectory, { recursive: true });
		await writeFile(configPath, `${JSON.stringify(document, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		return { added: true, server: preset };
	});
}
