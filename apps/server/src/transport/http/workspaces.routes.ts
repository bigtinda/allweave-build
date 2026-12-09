import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { LocalFolderListing } from "../../../../shared/src/protocol.ts";
import type { AgentService } from "../../agent.ts";
import { HttpError } from "../../security.ts";
import type { WorkspaceEvents } from "../../workspace-events.ts";
import type { WorkspaceService } from "../../workspaces/service.ts";
import { fileQuery, idParams } from "./schemas.ts";

export interface WorkspaceRoutesOptions {
	app: FastifyInstance;
	workspaces: WorkspaceService;
	agents: AgentService;
	workspaceEvents: WorkspaceEvents;
}

/**
 * Workbench HTTP routes for local workspaces, files and Git.
 */
export function registerWorkspaceRoutes(options: WorkspaceRoutesOptions): void {
	const { app, workspaces, agents, workspaceEvents } = options;

	app.get("/api/local-folders", async (request): Promise<LocalFolderListing> => {
		const { path } = z.object({ path: z.string().max(4096).optional() }).parse(request.query);
		return workspaces.browseLocal(path);
	});
	app.post("/api/local-folders/pick", async () => ({ path: await workspaces.pickFolder() }));
	app.get("/api/workspaces", async () => workspaces.list());
	app.post("/api/workspaces", async (request) => {
		const input = z
			.object({
				path: z.string().min(1).max(4096),
				name: z.string().min(1).max(100).optional(),
				authorize: z.boolean().default(false),
			})
			.parse(request.body);
		return workspaces.add(input);
	});
	app.patch("/api/workspaces/:id", async (request) => {
		const { id } = idParams.parse(request.params);
		const input = z
			.union([
				z.object({ name: z.string().trim().min(1).max(100) }).strict(),
				z.object({ path: z.string().trim().min(1).max(4096) }).strict(),
			])
			.parse(request.body);
		if ("path" in input) return workspaces.relocate(id, input.path);
		return workspaces.rename(id, input.name);
	});
	app.delete("/api/workspaces/:id", async (request) => {
		const { id } = idParams.parse(request.params);
		return workspaces.remove(id, (workspaceId) => agents.deleteWorkspaceSessions(workspaceId));
	});
	app.get("/api/workspaces/:id/git", async (request) => workspaces.changes(idParams.parse(request.params).id));
	app.get("/api/workspaces/:id/git/log", async (request) => {
		const { id } = idParams.parse(request.params);
		const { branch, limit, offset } = z
			.object({
				branch: z.string().min(1).max(200).optional(),
				limit: z.coerce.number().int().min(1).max(200).default(50),
				offset: z.coerce.number().int().min(0).max(10_000).default(0),
			})
			.parse(request.query);
		return workspaces.log(id, { limit, offset, ...(branch ? { branch } : {}) });
	});
	app.get("/api/workspaces/:id/git/show", async (request) => {
		const { id } = idParams.parse(request.params);
		const { sha } = z.object({ sha: z.string().min(4).max(40) }).parse(request.query);
		return workspaces.show(id, sha);
	});
	app.get("/api/workspaces/:id/git/tags", async (request) => ({
		tags: await workspaces.tags(idParams.parse(request.params).id),
	}));
	app.post("/api/workspaces/:id/git/discard", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, staged } = z
			.object({ path: z.string().min(1).max(4096), staged: z.boolean().default(false) })
			.parse(request.body);
		return workspaces.discard(id, path, staged);
	});
	app.get("/api/workspaces/:id/git/diff", async (request) => {
		const input = z
			.object({ path: z.string().min(1).max(4096), staged: z.enum(["true", "false"]).default("false") })
			.parse(request.query);
		return workspaces.diff(idParams.parse(request.params).id, input.path, input.staged === "true");
	});
	app.post("/api/workspaces/:id/git/index", async (request) => {
		const input = z
			.object({ path: z.string().min(1).max(4096), staged: z.boolean(), revision: z.string().length(64) })
			.strict()
			.parse(request.body);
		return workspaces.changeIndex(idParams.parse(request.params).id, input.path, input.staged, input.revision);
	});
	app.post("/api/workspaces/:id/git/commit", async (request) => {
		const input = z
			.object({ message: z.string().trim().min(1).max(4000), revision: z.string().length(64) })
			.strict()
			.parse(request.body);
		return workspaces.commit(idParams.parse(request.params).id, input.message, input.revision);
	});
	app.post("/api/workspaces/:id/git/branches", async (request) => {
		const input = z
			.object({
				action: z.enum(["create", "switch", "delete"]),
				name: z.string().min(1).max(200),
				revision: z.string().length(64),
				base: z.string().min(1).max(200).optional(),
			})
			.strict()
			.parse(request.body);
		const workspace = workspaces.get(idParams.parse(request.params).id);
		if (
			input.action === "switch" &&
			agents
				.list()
				.some(
					(session) =>
						session.workspaceId === workspace.id &&
						(session.status === "running" || session.status === "approval"),
				)
		)
			throw new HttpError(409, "此项目有任务正在执行，请停止任务后切换分支。");
		return workspaces.changeBranch(workspace.id, input.action, input.name, input.revision, input.base);
	});
	app.get("/api/workspaces/:id/files", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path } = fileQuery.parse(request.query);
		return workspaces.files(id).list(path);
	});
	app.get("/api/workspaces/:id/file", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, preview } = fileQuery.parse(request.query);
		return workspaces.files(id).read(path, preview === "true");
	});
	app.get("/api/workspaces/:id/image", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path } = fileQuery.parse(request.query);
		return workspaces.files(id).readImage(path);
	});
	app.get("/api/workspaces/:id/document", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path } = fileQuery.parse(request.query);
		return workspaces.files(id).readDocument(path);
	});
	app.get("/api/workspaces/:id/file/page", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, offset, limit } = z
			.object({
				path: z.string().min(1).max(4096),
				offset: z.coerce.number().int().min(0).default(0),
				limit: z.coerce
					.number()
					.int()
					.min(1024)
					.max(256 * 1024)
					.default(64 * 1024),
			})
			.parse(request.query);
		return workspaces.files(id).readPage(path, offset, limit);
	});
	app.put("/api/workspaces/:id/file", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, content, revision } = z
			.object({
				path: z.string().min(1).max(4096),
				content: z.string().max(1024 * 1024),
				revision: z.string().length(64),
			})
			.parse(request.body);
		return workspaces.files(id).write(path, content, revision);
	});
	app.get("/api/workspaces/:id/events", async (request, reply) => {
		const workspace = workspaces.get(idParams.parse(request.params).id);
		reply.hijack();
		reply.raw.writeHead(200, {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-cache, no-transform",
			Connection: "keep-alive",
		});
		const unsubscribe = workspaceEvents.subscribe(workspace.id, workspace.path, (change) => {
			reply.raw.write(`data: ${JSON.stringify(change)}\n\n`);
		});
		const heartbeat = setInterval(() => reply.raw.write(": ping\n\n"), 25_000);
		const stop = () => {
			clearInterval(heartbeat);
			unsubscribe();
		};
		request.raw.on("close", stop);
		reply.raw.on("error", stop);
	});
	app.get("/api/workspaces/:id/files/search", async (request) => {
		const { id } = idParams.parse(request.params);
		const { q, mode, limit } = z
			.object({
				q: z.string().trim().min(1).max(200),
				mode: z.enum(["name", "content"]).default("name"),
				limit: z.coerce.number().int().min(1).max(100).default(50),
			})
			.parse(request.query);
		return workspaces.files(id).search(q, mode, limit);
	});
	app.post("/api/workspaces/:id/file/mkdir", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path } = z.object({ path: z.string().min(1).max(4096) }).parse(request.body);
		return workspaces.files(id).mkdir(path);
	});
	app.post("/api/workspaces/:id/file/rename", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, to } = z
			.object({ path: z.string().min(1).max(4096), to: z.string().min(1).max(4096) })
			.parse(request.body);
		return workspaces.files(id).rename(path, to);
	});
	app.delete("/api/workspaces/:id/file", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, recursive } = z
			.object({ path: z.string().min(1).max(4096), recursive: z.enum(["true", "false"]).default("false") })
			.parse(request.query);
		await workspaces.files(id).remove(path, recursive === "true");
		return { deleted: true };
	});
	app.post("/api/workspaces/:id/file/upload", async (request) => {
		const { id } = idParams.parse(request.params);
		const { path, contentBase64, overwrite } = z
			.object({
				path: z.string().min(1).max(4096),
				contentBase64: z
					.string()
					.min(1)
					.max(32 * 1024 * 1024),
				overwrite: z.boolean().default(false),
			})
			.parse(request.body);
		return workspaces.files(id).upload(path, Buffer.from(contentBase64, "base64"), overwrite);
	});
}
