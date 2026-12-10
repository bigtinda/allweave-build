import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AgentService } from "../../agent.ts";
import { importSkillPackage } from "../../resource-imports.ts";
import type { StorageManager } from "../../storage.ts";
import type { UpdateChecker } from "../../update.ts";
import type { WorkspaceService } from "../../workspaces/service.ts";
import { resourceImportFiles } from "./schemas.ts";

export interface ResourceRoutesOptions {
	app: FastifyInstance;
	storage: StorageManager;
	agents: AgentService;
	workspaces: WorkspaceService;
	agentDirectory: string;
	update: UpdateChecker;
}

/** Storage maintenance, model catalogue, update checks and skill imports. */
export function registerResourceRoutes(options: ResourceRoutesOptions): void {
	const { app, agents, agentDirectory, storage, update, workspaces } = options;
	app.get("/api/update", async (request) => {
		const { force } = z.object({ force: z.coerce.boolean().default(false) }).parse(request.query);
		return update.check(force);
	});
	app.post("/api/update/download", async () => update.download());
	app.post("/api/update/open", async () => update.open());
	app.get("/api/storage", async () => storage.summary());
	app.post("/api/storage/compact", async () => storage.compact());
	app.get("/api/storage/backups", async () => ({ backups: await storage.backups() }));
	app.post("/api/storage/backups", async (request) => {
		const { name } = z.object({ name: z.string().trim().min(1).max(80).optional() }).parse(request.body ?? {});
		return storage.backup(name);
	});
	app.delete("/api/storage/backups/:name", async (request) => {
		await storage.deleteBackup(z.object({ name: z.string().min(1).max(80) }).parse(request.params).name);
		return { deleted: true };
	});
	app.post("/api/storage/restore", async (request) => {
		const { name } = z.object({ name: z.string().min(1).max(80) }).parse(request.body);
		return storage.restore(name);
	});
	app.get("/api/models", async (request) => {
		const { sessionId } = z.object({ sessionId: z.string().uuid().optional() }).parse(request.query);
		if (sessionId) workspaces.get(agents.get(sessionId).workspaceId);
		return agents.models(sessionId);
	});
	app.get("/api/skills", async (request) => {
		const { sessionId } = z.object({ sessionId: z.string().uuid() }).parse(request.query);
		workspaces.get(agents.get(sessionId).workspaceId);
		return agents.resources(sessionId);
	});
	app.post("/api/skills/import", { bodyLimit: 12 * 1024 * 1024 }, async (request) => {
		const { files } = z.object({ files: resourceImportFiles }).strict().parse(request.body);
		return importSkillPackage(agentDirectory, files);
	});
}
