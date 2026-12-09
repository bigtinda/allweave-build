import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { McpOAuthService } from "../../mcp-oauth.ts";
import type { McpTrustStore } from "../../mcp-trust.ts";
import type { WorkspaceService } from "../../workspaces/service.ts";

export interface McpRoutesOptions {
	app: FastifyInstance;
	mcpTrust: McpTrustStore;
	oauth: McpOAuthService;
	workspaces: WorkspaceService;
}

const workspaceQuery = z.object({ workspaceId: z.string().uuid() });
const serverParams = z.object({ server: z.string().trim().min(1).max(120) });

/** Project-level MCP configuration, its trust records and interactive OAuth. */
export function registerMcpRoutes(options: McpRoutesOptions): void {
	const { app, mcpTrust, oauth, workspaces } = options;
	const pathOf = (workspaceId: string): string => workspaces.get(workspaceId).path;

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
}
