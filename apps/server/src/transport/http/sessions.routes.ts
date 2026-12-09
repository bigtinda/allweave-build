import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AccessMode } from "../../../../shared/src/protocol.ts";
import type { AgentService } from "../../agent.ts";
import { HttpError } from "../../security.ts";
import type { TerminalService } from "../../sessions/terminal.ts";
import type { TaskRegistry } from "../../tasks.ts";
import type { WorkspaceService } from "../../workspaces/service.ts";
import { registerSessionStream } from "../websocket/session-stream.ts";
import { accessMode, idParams, thinkingLevel } from "./schemas.ts";

export interface SessionRoutesOptions {
	app: FastifyInstance;
	agents: AgentService;
	workspaces: WorkspaceService;
	terminal: TerminalService;
	tasks: TaskRegistry;
}

function titleFromFirstMessage(text: string, attachments: Array<{ name: string; content: string }>): string {
	const source =
		text === "请阅读附件“用户输入.txt”，并根据其中内容完成任务。"
			? (attachments.find((file) => file.name === "用户输入.txt")?.content ?? text)
			: text;
	const firstLine = source
		.replace(/\r\n?/gu, "\n")
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.length > 0 && !line.startsWith("```"));
	const cleaned = (firstLine ?? source.trim())
		.replace(/^(?:#{1,6}\s*|[-*+]\s+|\d+[.)]\s+)/u, "")
		.replace(/\s+/gu, " ")
		.trim();
	const sentence = cleaned.split(/[。！？!?；;]/u, 1)[0]?.trim() || cleaned;
	const characters = Array.from(sentence);
	return characters.length > 48 ? `${characters.slice(0, 47).join("").trimEnd()}…` : sentence;
}

/**
 * Re-authorize persisted workspaces on every session route, including WebSocket.
 * The bootstrap registers it so the Fastify hooks stay in the composition root.
 */
export function authorizeSessionWorkspace(
	agents: AgentService,
	workspaces: WorkspaceService,
): (request: FastifyRequest) => Promise<void> {
	return async (request) => {
		const match = request.url.match(/^\/(?:api|ws)\/sessions\/([^/?]+)/);
		if (match) workspaces.get(agents.get(z.string().uuid().parse(match[1])).workspaceId);
	};
}

/** Session lifecycle: create, message, branch, model, approval and the live stream. */
export function registerSessionRoutes(options: SessionRoutesOptions): void {
	const { app, agents, tasks, terminal, workspaces } = options;
	app.get("/api/sessions", async () => agents.list());
	app.get("/api/usage", async () => agents.usage());
	app.post("/api/sessions", async (request) => {
		const startedAt = performance.now();
		const input = z
			.object({ workspaceId: z.string().uuid(), title: z.string().min(1).max(120).default("新会话") })
			.parse(request.body);
		const workspace = workspaces.get(input.workspaceId);
		if (workspace.kind === "plugin-development") throw new HttpError(409, "请从插件开发入口创建开发会话");
		const session = await agents.create(input.workspaceId, input.title);
		const creationMs = Math.round(performance.now() - startedAt);
		if (creationMs >= 250)
			request.log.warn({ sessionId: session.id, durationMs: creationMs }, "Slow session creation");
		const warmStartedAt = performance.now();
		void agents
			.warm(session.id)
			.then(() => {
				const durationMs = Math.round(performance.now() - warmStartedAt);
				if (durationMs >= 250)
					request.log.info({ sessionId: session.id, durationMs }, "Session runtime warmup completed");
			})
			.catch((error: unknown) => {
				request.log.warn({ err: error, sessionId: session.id }, "Session runtime warmup failed");
			});
		return session;
	});
	app.get("/api/sessions/:id", async (request) => agents.get(idParams.parse(request.params).id));
	app.patch("/api/sessions/:id", async (request) => {
		const { id } = idParams.parse(request.params);
		agents.rename(id, z.object({ title: z.string().min(1).max(120) }).parse(request.body).title);
		return agents.get(id);
	});
	app.post("/api/sessions/:id/archive", async (request) => agents.archive(idParams.parse(request.params).id));
	app.post("/api/sessions/:id/restore", async (request) => agents.restore(idParams.parse(request.params).id));
	app.delete("/api/sessions/:id", async (request) => {
		await agents.delete(idParams.parse(request.params).id);
		return { deleted: true };
	});
	app.post("/api/sessions/:id/steer", async (request, reply) => {
		const { text } = z.object({ text: z.string().trim().min(1).max(100_000) }).parse(request.body);
		await agents.steer(idParams.parse(request.params).id, text);
		return reply.code(202).send({ accepted: true });
	});
	const queueInput = z.object({
		text: z.string().trim().min(1).max(100_000),
		attachments: z
			.array(z.object({ name: z.string().trim().min(1).max(200), content: z.string().max(100_000) }))
			.max(6)
			.default([]),
		references: z.array(z.string().max(4096)).max(20).default([]),
		images: z
			.array(
				z.object({
					name: z.string().trim().min(1).max(200),
					mimeType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
					path: z.string().min(1).max(4096),
				}),
			)
			.max(4)
			.default([]),
	});
	const queuedImages = async (
		id: string,
		images: Array<{ name: string; mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; path: string }>,
	) => {
		const session = agents.get(id);
		return Promise.all(
			images.map(async (image) => {
				const checked = await workspaces.checkAttachment(id, session.workspaceId, image.path, image.mimeType);
				return { name: image.name, mimeType: checked.mimeType, path: checked.path };
			}),
		);
	};
	app.post("/api/sessions/:id/queue", async (request, reply) => {
		const { id } = idParams.parse(request.params);
		const input = queueInput.parse(request.body);
		const images = await queuedImages(id, input.images);
		const item = agents.enqueue(id, {
			text: input.text,
			attachments: input.attachments,
			references: input.references,
			images,
		});
		return reply.code(201).send(item);
	});
	app.put("/api/sessions/:id/queue/:itemId", async (request) => {
		const { id } = idParams.parse(request.params);
		const { itemId } = z.object({ id: z.string().uuid(), itemId: z.string().uuid() }).parse(request.params);
		const input = queueInput.parse(request.body);
		const images = await queuedImages(id, input.images);
		return agents.updateQueued(id, itemId, {
			text: input.text,
			attachments: input.attachments,
			references: input.references,
			images,
		});
	});
	app.delete("/api/sessions/:id/queue/:itemId", async (request) => {
		const { id } = idParams.parse(request.params);
		const { itemId } = z.object({ id: z.string().uuid(), itemId: z.string().uuid() }).parse(request.params);
		agents.removeQueued(id, itemId);
		return { deleted: true };
	});
	app.post("/api/sessions/:id/queue/:itemId/send", async (request, reply) => {
		const { id } = idParams.parse(request.params);
		const { itemId } = z.object({ id: z.string().uuid(), itemId: z.string().uuid() }).parse(request.params);
		await agents.sendQueued(id, itemId);
		return reply.code(202).send({ accepted: true });
	});
	app.post("/api/sessions/:id/resume", async (request, reply) => {
		await agents.resume(idParams.parse(request.params).id);
		return reply.code(202).send({ accepted: true });
	});
	app.post("/api/sessions/:id/retry", async (request, reply) => {
		const { mode } = z.object({ mode: z.enum(["same-turn", "continue"]) }).parse(request.body);
		await agents.retry(idParams.parse(request.params).id, mode);
		return reply.code(202).send({ accepted: true });
	});
	app.post("/api/sessions/:id/attachments", { bodyLimit: workspaces.attachmentBodyLimit() }, async (request) => {
		const { id } = idParams.parse(request.params);
		const { name, kind } = z
			.object({ name: z.string().trim().min(1).max(200), kind: z.enum(["text", "image"]) })
			.parse(request.query);
		if (!Buffer.isBuffer(request.body)) throw new HttpError(400, "附件请求必须使用 application/octet-stream");
		const session = agents.get(id);
		return workspaces.saveAttachment(id, session.workspaceId, name, request.body, kind);
	});
	app.get("/api/sessions/:id/images", async (request, reply) => {
		const { id } = idParams.parse(request.params);
		const { path } = z.object({ path: z.string().min(1).max(4096) }).parse(request.query);
		const session = agents.get(id);
		const image = await workspaces.files(session.workspaceId).readImage(path);
		return reply
			.type(image.mime)
			.header("Cache-Control", "private, max-age=3600")
			.send(Buffer.from(image.base64, "base64"));
	});
	app.post("/api/sessions/:id/messages", async (request, reply) => {
		const { text, attachments, references, images, interrupt } = z
			.object({
				text: z.string().trim().min(1).max(100_000),
				attachments: z
					.array(z.object({ name: z.string().trim().min(1).max(200), content: z.string().max(100_000) }))
					.max(6)
					.default([]),
				references: z.array(z.string().max(4096)).max(20).default([]),
				images: z
					.array(
						z.object({
							name: z.string().trim().min(1).max(200),
							mimeType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
							path: z.string().min(1).max(4096),
						}),
					)
					.max(4)
					.default([]),
				interrupt: z.boolean().default(false),
			})
			.parse(request.body);
		const { id } = idParams.parse(request.params);
		const startedAt = performance.now();
		const session = agents.get(id);
		const checkedImages = await Promise.all(
			images.map(async (image) => {
				const checked = await workspaces.checkAttachment(id, session.workspaceId, image.path, image.mimeType);
				return { name: image.name, mimeType: checked.mimeType, path: checked.path };
			}),
		);
		const firstUserMessage = !session.messages.some((message) => message.role === "user");
		if (session.title === "新会话" && firstUserMessage) {
			const title = titleFromFirstMessage(text, attachments);
			if (title) agents.rename(id, title);
		}
		const prompt =
			text +
			attachments
				.map(
					(file) =>
						`\n\nAttached text file ${JSON.stringify(file.name)}:\n<attachment>\n${file.content}\n</attachment>`,
				)
				.join("");
		if (interrupt) await agents.interrupt(id, prompt, references, checkedImages);
		else await agents.prompt(id, prompt, references, checkedImages);
		if (firstUserMessage)
			request.log.info(
				{ sessionId: id, setupDurationMs: Math.round(performance.now() - startedAt) },
				"First message accepted",
			);
		return reply.code(202).send({ accepted: true, title: agents.get(id).title });
	});
	app.post("/api/sessions/:id/recall", async (request) => {
		const { messageId } = z
			.object({ messageId: z.string().min(1).max(200) })
			.strict()
			.parse(request.body);
		return agents.recall(idParams.parse(request.params).id, messageId);
	});
	app.post("/api/sessions/:id/branch", async (request) => {
		const { messageId } = z
			.object({ messageId: z.string().min(1).max(200) })
			.strict()
			.parse(request.body);
		return agents.branch(idParams.parse(request.params).id, messageId);
	});
	app.post("/api/sessions/:id/compact", async (request) => {
		const { keepRecentTokens } = z
			.object({ keepRecentTokens: z.number().int().min(100).max(200_000).optional() })
			.parse(request.body ?? {});
		return agents.compact(idParams.parse(request.params).id, { keepRecentTokens });
	});
	app.post("/api/sessions/:id/abort", async (request) => {
		await agents.abort(idParams.parse(request.params).id);
		return { stopped: true };
	});
	app.post("/api/sessions/:id/recover", async (request) => agents.recover(idParams.parse(request.params).id));
	app.put("/api/sessions/:id/model", async (request) => {
		const input = z
			.object({ provider: z.string(), modelId: z.string(), thinkingLevel: thinkingLevel.optional() })
			.parse(request.body);
		const { id } = idParams.parse(request.params);
		await agents.setModel(id, input.provider, input.modelId, input.thinkingLevel);
		return agents.get(id);
	});
	app.put("/api/sessions/:id/access-mode", async (request) => {
		const { id } = idParams.parse(request.params);
		const input = z.object({ accessMode }).parse(request.body);
		return agents.setAccessMode(id, input.accessMode as AccessMode);
	});
	app.post("/api/sessions/:id/approvals/:approvalId", async (request) => {
		const { id, approvalId } = z
			.object({ id: z.string().uuid(), approvalId: z.string().uuid() })
			.parse(request.params);
		const body = z
			.object({ approved: z.boolean(), hunks: z.array(z.number().int().min(0)).max(1000).optional() })
			.parse(request.body);
		agents.approve(id, approvalId, body.approved, body.hunks);
		return { accepted: true };
	});
	app.get("/api/terminal/shells", async () => ({ shells: terminal.shells() }));
	app.post("/api/sessions/:id/terminal", async (request) => {
		const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
		const { command, shell } = z
			.object({
				command: z.string().trim().min(1).max(2_000),
				shell: z.enum(["powershell", "cmd", "bash"]).optional(),
			})
			.parse(request.body);
		const session = agents.get(id);
		const cwd = workspaces.get(session.workspaceId).path;
		const run = terminal.start(id, cwd, command, shell);
		const task = tasks.add({
			sessionId: id,
			kind: "terminal",
			label: command,
			cwd,
			shell: run.shell,
			handle: {
				read: (offset) => terminal.read(id, run.id, offset),
				kill: () => {
					terminal.kill(id, run.id);
				},
			},
		});
		return { ...run, taskId: task.id };
	});
	app.get("/api/sessions/:id/tasks", async (request) => {
		const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
		return { tasks: tasks.list(id) };
	});
	app.get("/api/sessions/:id/tasks/:taskId", async (request) => {
		const { id, taskId } = z.object({ id: z.string().uuid(), taskId: z.string().uuid() }).parse(request.params);
		const { offset } = z.object({ offset: z.coerce.number().int().min(0).default(0) }).parse(request.query);
		return tasks.output(id, taskId, offset);
	});
	app.post("/api/sessions/:id/tasks/:taskId/kill", async (request) => {
		const { id, taskId } = z.object({ id: z.string().uuid(), taskId: z.string().uuid() }).parse(request.params);
		return tasks.kill(id, taskId);
	});
	app.delete("/api/sessions/:id/tasks", async (request) => {
		const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
		tasks.clear(id);
		terminal.clearFinished(id);
		return { cleared: true };
	});
	app.get("/api/sessions/:id/terminal/:runId", async (request) => {
		const { id, runId } = z.object({ id: z.string().uuid(), runId: z.string().uuid() }).parse(request.params);
		const { offset } = z.object({ offset: z.coerce.number().int().min(0).default(0) }).parse(request.query);
		return terminal.read(id, runId, offset);
	});
	app.post("/api/sessions/:id/terminal/:runId/kill", async (request) => {
		const { id, runId } = z.object({ id: z.string().uuid(), runId: z.string().uuid() }).parse(request.params);
		return terminal.kill(id, runId);
	});
	app.get("/api/sessions/:id/side-threads", async (request) => {
		const { id } = idParams.parse(request.params);
		return { threads: agents.sideThreads(id) };
	});
	app.post("/api/sessions/:id/side-threads", async (request) => {
		const { id } = idParams.parse(request.params);
		const { title } = z.object({ title: z.string().trim().min(1).max(200).optional() }).parse(request.body ?? {});
		return agents.createSideThread(id, title);
	});
	app.post("/api/sessions/:id/side-threads/:threadId/promote", async (request) => {
		const { id, threadId } = z.object({ id: z.string().uuid(), threadId: z.string().uuid() }).parse(request.params);
		const thread = agents.get(threadId);
		if (thread.parentSessionId !== id) throw new HttpError(404, "该侧边对话不属于此会话");
		return agents.promoteSideThread(threadId);
	});
	app.get("/ws/sessions/:id", { websocket: true }, (socket, request) => {
		const { id } = idParams.parse(request.params);
		const after = z.coerce
			.number()
			.int()
			.nonnegative()
			.default(0)
			.parse((request.query as { after?: string }).after);
		registerSessionStream(socket, agents, id, after, request.log);
	});
}
