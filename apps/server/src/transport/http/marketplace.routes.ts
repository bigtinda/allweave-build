import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AgentService } from "../../agent.ts";
import type { McpApps } from "../../marketplace/apps.ts";
import type { PluginMarketplace } from "../../marketplace/service.ts";
import { HttpError } from "../../security.ts";
import type { WorkspaceService } from "../../workspaces/service.ts";

const valuesSchema = z.record(z.string().max(200), z.union([z.string().max(16_384), z.number().finite(), z.boolean()]));
const githubSource = z.object({ repository: z.string().min(1).max(300), ref: z.string().max(200).optional() });
const idParams = z.object({ id: z.string().regex(/^market-[a-f0-9]{20}$/u) });
const appParams = z.object({ id: z.string().uuid() });
const appInput = z.object({ workspaceId: z.string().uuid(), server: z.string().min(1).max(300) });

export function registerMarketplaceRoutes(options: {
	app: FastifyInstance;
	marketplace: PluginMarketplace;
	apps: McpApps;
	agents: AgentService;
	workspaces: WorkspaceService;
}): void {
	const { app, marketplace, apps, agents, workspaces } = options;
	const changed = async () => {
		await apps.reset();
		await agents.refreshIdleAgentsForPluginChange();
	};
	app.get("/api/marketplace/installed", () => marketplace.list());
	app.get("/api/marketplace/registry", (request) => {
		const input = z
			.object({ search: z.string().max(200).optional(), cursor: z.string().max(2000).optional() })
			.parse(request.query);
		return marketplace.searchRegistry(input.search, input.cursor);
	});
	app.post("/api/marketplace/registry/preview", (request) => {
		const input = z
			.object({
				name: z.string().min(1).max(300),
				version: z.string().min(1).max(200),
				target: z.string().regex(/^(?:package|remote):\d+$/u),
			})
			.strict()
			.parse(request.body);
		return marketplace.previewRegistry(input.name, input.version, input.target);
	});
	app.post("/api/marketplace/github/browse", (request) => {
		const input = githubSource.strict().parse(request.body);
		return marketplace.githubSkills(input.repository, input.ref);
	});
	app.post("/api/marketplace/github/preview", (request) => {
		const input = githubSource
			.extend({ path: z.string().min(1).max(1000), commit: z.string().regex(/^[a-f0-9]{40}$/u) })
			.strict()
			.parse(request.body);
		return marketplace.previewGithub(input, input.commit);
	});
	app.post("/api/marketplace/bundles/preview", { bodyLimit: 32 * 1024 * 1024 }, (request) => {
		if (!Buffer.isBuffer(request.body)) throw new HttpError(400, "请上传 MCP Bundle 文件");
		return marketplace.previewBundle(request.body);
	});
	app.post("/api/marketplace/install", async (request) => {
		const input = z
			.object({ token: z.string().uuid(), values: valuesSchema.default({}) })
			.strict()
			.parse(request.body);
		const installed = await marketplace.install(input.token, input.values);
		await changed();
		return installed;
	});
	app.patch("/api/marketplace/installed/:id", async (request) => {
		const { id } = idParams.parse(request.params);
		const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(request.body);
		const result = await marketplace.setEnabled(id, enabled);
		await changed();
		return result;
	});
	app.delete("/api/marketplace/installed/:id", async (request) => {
		const result = await marketplace.uninstall(idParams.parse(request.params).id);
		await changed();
		return result;
	});
	app.post("/api/marketplace/installed/:id/update", (request) =>
		marketplace.updatePreview(idParams.parse(request.params).id),
	);
	app.get("/api/marketplace/apps/servers", (request) => {
		const { workspaceId } = z.object({ workspaceId: z.string().uuid() }).parse(request.query);
		return { servers: apps.servers(workspaces.get(workspaceId).path) };
	});
	app.post("/api/marketplace/apps/tools", (request) => {
		const input = appInput.strict().parse(request.body);
		return apps.tools(workspaces.get(input.workspaceId).path, input.server);
	});
	app.post("/api/marketplace/apps/open", (request) => {
		const input = appInput
			.extend({ tool: z.string().min(1).max(300), input: z.record(z.string(), z.unknown()) })
			.strict()
			.parse(request.body);
		return apps.open(workspaces.get(input.workspaceId).path, input.server, input.tool, input.input);
	});
	app.get("/api/marketplace/apps/:id", (request) => apps.get(appParams.parse(request.params).id));
	app.post("/api/marketplace/apps/:id/call", (request) => {
		const { id } = appParams.parse(request.params);
		const input = z
			.object({ name: z.string().min(1).max(300), arguments: z.record(z.string(), z.unknown()).default({}) })
			.strict()
			.parse(request.body);
		return apps.call(id, input.name, input.arguments);
	});
	app.post("/api/marketplace/apps/:id/resource", (request) => {
		const { id } = appParams.parse(request.params);
		const { uri } = z
			.object({ uri: z.string().max(2048) })
			.strict()
			.parse(request.body);
		return apps.read(id, uri);
	});
	app.delete("/api/marketplace/apps/:id", async (request) => {
		await apps.closeView(appParams.parse(request.params).id);
		return { closed: true };
	});
}
