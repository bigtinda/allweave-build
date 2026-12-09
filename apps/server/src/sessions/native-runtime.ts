import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
	buildContext,
	compactMessages,
	createBuiltinTools,
	decideToolAccess,
	discoverAgentResources,
	discoverResources,
	estimateMessages,
	estimateText,
	fitsBudget,
	isConversationOnly,
	LocalWorkspace,
	type NativeImage,
	NativeLoopLimitError,
	type NativeMessage,
	NativeModelError,
	type NativeResourceInfo,
	type NativeTool,
	type NativeToolCall,
	runNativeLoop,
} from "@allweave/kernel";
import {
	createCodemodeNativeTool,
	createMcpManager,
	FileOAuthProvider,
	loadMcpConfig,
	type McpManager,
	ModelGateway,
	modelOption,
	type NativeModelRuntime,
} from "@allweave/kernel-adapters";
import type { Api, Model } from "@allweave/model";
import type {
	ApprovalHunk,
	ChatMessage,
	ChatToolCall,
	ChatToolResult,
	ModelOption,
	Resources,
	ThinkingLevel,
	ToolCall,
} from "../../../shared/src/protocol.ts";
import { createCodeSearchTool } from "../code-index.ts";
import { createLspDiagnosticsTool, type LspClient } from "../lsp.ts";
import { HttpError } from "../security.ts";
import { applySelectedHunks, approvalHunks, type LineHunk, lineHunks } from "./diffs.ts";
import { createNativeWorkbenchTools } from "./native-tools.ts";
import type { AgentRuntime, AgentRuntimeInput, BranchOutcome, RuntimeModel, RuntimeUsage } from "./runtime.adapter.ts";
import type { RuntimeEvent } from "./runtime-events.ts";
import { createSubagentTool } from "./subagent.ts";
import { createTaskTrackedTestTool, createTestRunnerTool } from "./test-runner.ts";

function nativeHistory(messages: readonly ChatMessage[]): NativeMessage[] {
	const history: NativeMessage[] = [];
	for (const message of messages) {
		const timestamp = Date.parse(message.timestamp) || Date.now();
		history.push({
			role: message.role,
			text: message.text,
			images: message.images?.map((image) => ({
				name: image.name,
				mimeType: image.mimeType,
				path: image.path,
				data: image.data,
			})),
			thinking: message.thinking || undefined,
			timestamp,
		});
		if (message.role !== "assistant") continue;
		const assistant = history[history.length - 1];
		if (message.toolCalls?.length) {
			assistant.toolCalls = message.toolCalls.map((call) => ({
				id: call.id,
				name: call.name,
				input: (call.input ?? {}) as Record<string, unknown>,
			}));
		}
		for (const result of message.toolResults ?? []) {
			history.push({
				role: "tool",
				text: result.output ?? "",
				toolCallId: result.toolCallId,
				toolName: result.name,
				isError: result.isError,
				timestamp: result.timestamp ? Date.parse(result.timestamp) : timestamp,
			});
		}
	}
	return history;
}

function chatMessage(message: NativeMessage): ChatMessage {
	return {
		id: message.role === "assistant" ? `assistant:${randomUUID()}` : `user:${randomUUID()}`,
		role: message.role === "assistant" ? "assistant" : "user",
		text: message.text,
		images: message.images,
		thinking: message.thinking ?? "",
		complete: false,
		timestamp: new Date(message.timestamp).toISOString(),
	};
}

interface ReviewDecision {
	allowed: boolean;
	reason?: string;
}

/** Read the reviewer's JSON verdict; anything malformed escalates to the user. */
function parseReview(text: string): ReviewDecision {
	const trimmed = text
		.trim()
		.replace(/^```(?:json)?/iu, "")
		.replace(/```$/u, "")
		.trim();
	const start = trimmed.indexOf("{");
	const end = trimmed.lastIndexOf("}");
	if (start >= 0 && end > start) {
		try {
			const parsed = JSON.parse(trimmed.slice(start, end + 1)) as { allow?: unknown; reason?: unknown };
			if (typeof parsed.allow === "boolean") {
				const reason =
					typeof parsed.reason === "string" && parsed.reason.trim()
						? parsed.reason.trim().slice(0, 500)
						: undefined;
				return { allowed: parsed.allow, ...(reason ? { reason } : {}) };
			}
		} catch {
			// Fall through to the conservative default.
		}
	}
	return { allowed: false, reason: "审查结果无法解析，已转入人工确认" };
}

/** A single run exceeded its watchdog deadline. Recoverable: retry or continue. */
export class RunDeadlineError extends Error {
	readonly kind = "run_timeout";

	constructor(message: string) {
		super(message);
		this.name = "RunDeadlineError";
	}
}

/**
 * Short-session native runtime. It owns the loop, tool execution and the event
 * projection contract; provider auth/model access stays in the server adapter.
 */
export class NativeAgentRuntime implements AgentRuntime {
	readonly sessionFile = undefined;
	readonly handlesPlanMode = true;
	private readonly input: AgentRuntimeInput;
	private readonly modelRuntime: NativeModelRuntime;
	private readonly agentDir: string;
	private readonly builtinTools = createBuiltinTools();
	private tools: NativeTool[] = this.builtinTools;
	private readonly workspace: LocalWorkspace;
	private readonly listeners = new Set<(event: RuntimeEvent) => void>();
	private messages: ChatMessage[];
	private controller: AbortController | undefined;
	private takeSteering: (() => string[]) | undefined;
	private model: Model<Api> | undefined;
	private thinking: ThinkingLevel;
	private tokens: RuntimeUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
	private compactionCount = 0;
	private compactedBase: NativeMessage[] | undefined;
	private compactedThrough = 0;
	private estimateScale = 1;
	private resourcesLoaded: NativeResourceInfo[] = [];
	/** Inputs of the last run that ended in an error; cleared when a run succeeds. */
	private lastFailedTurn: { text: string; images?: NativeImage[] } | undefined;
	/** Set when the current run completed a tool that may have side effects. */
	private toolSideEffects = false;
	/** Language server processes, started only when the diagnostics tool runs. */
	private readonly lspClients = new Map<string, LspClient>();
	/** Set by message deltas since the last completed assistant message. */
	private emittedDeltas = false;
	/** Automatic review verdicts of the current run, keyed by call signature. */
	private reviewCache = new Map<string, ReviewDecision>();

	private mcp: Promise<McpManager> | undefined;
	private mcpKey = "";

	private taskSystem(system: string): string {
		if (this.input.pluginDevelopment)
			return `${system}

## Plugin development
Only create or upgrade declarative plugin manifests when the user's request calls for implementation. Greetings and questions about plugins do not authorize creation or installation. For an implementation task, use plugin_list before changing a plugin, then plugin_validate; only call plugin_install when installation or enabling is authorized. Keep manifests under plugins/<name>/plugin.json and pass that workspace-relative path to plugin_validate/plugin_install. Manifests use fields, table/board views and navigation; do not invent executable capabilities.`;
		if (this.input.accessMode() === "plan")
			return `${system}

## Plan mode
For implementation requests, analyze the task and propose a clear plan. Simple questions need a direct answer. Read-only tools are allowed when needed; do not modify files, run state-changing commands, or call tools with external side effects. Wait for explicit user approval before execution.`;
		return system;
	}

	constructor(input: AgentRuntimeInput, modelRuntime: NativeModelRuntime, agentDir: string) {
		this.input = input;
		this.modelRuntime = modelRuntime;
		this.agentDir = agentDir;
		this.workspace = new LocalWorkspace(input.cwd);
		this.thinking = input.state().thinkingLevel;
		this.estimateScale = input.state().tokenScale ?? 1;
		this.messages = input.state().messages.map((message) => ({ ...message }));
		this.restoreCompactionBase();
	}

	/** Reload the compaction base written by the last manual compaction, if any. */
	private restoreCompactionBase(): void {
		const file = this.input.sessionStateFile;
		if (!file) return;
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8")) as {
				base?: NativeMessage[];
				through?: number;
			};
			if (Array.isArray(parsed.base) && parsed.base.length > 0) {
				this.compactedBase = parsed.base;
				this.compactedThrough = Number.isInteger(parsed.through) ? Number(parsed.through) : 0;
			}
		} catch {
			// A missing or unreadable sidecar just means no earlier compaction.
		}
	}

	/** Persist or clear the compaction base; failures never break a run. */
	private async persistCompactionBase(): Promise<void> {
		const file = this.input.sessionStateFile;
		if (!file) return;
		try {
			if (!this.compactedBase?.length) {
				await rm(file, { force: true });
				return;
			}
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, `${JSON.stringify({ base: this.compactedBase, through: this.compactedThrough })}\n`, {
				encoding: "utf8",
				mode: 0o600,
			});
		} catch {
			// The in-memory base still works for this process.
		}
	}

	private emit(phase: "started" | "ended" | "update", adapted: RuntimeEvent["adapted"]): void {
		for (const listener of this.listeners) listener({ phase, adapted });
	}

	private currentModel(): Model<Api> | undefined {
		if (this.model) return this.model;
		const selected = this.input.state().model;
		this.model = selected
			? this.modelRuntime.getModel(selected.provider, selected.id)
			: this.modelRuntime.getModels()[0];
		return this.model;
	}

	private mcpTools(): Promise<McpManager | undefined> {
		if (this.input.pluginDevelopment || process.env.ALLWEAVE_MCP === "off") return Promise.resolve(undefined);
		// Project-level MCP configs can launch arbitrary commands; they load only
		// after the workspace config hash has been trusted by the user.
		const config = loadMcpConfig({
			agentDir: this.agentDir,
			cwd: this.input.cwd,
			projectTrusted: this.input.projectMcpTrusted?.() ?? false,
		});
		const key = JSON.stringify([...config.servers]);
		if (this.mcp && key === this.mcpKey) return this.mcp;
		const previous = this.mcp;
		this.mcpKey = key;
		if (config.servers.size === 0) {
			this.mcp = undefined;
			void previous?.then((manager) => manager.close());
			return Promise.resolve(undefined);
		}
		this.mcp = createMcpManager({
			servers: config.servers,
			oauthProvider: (name, server) =>
				server.auth?.type === "oauth" && server.auth.grant === "authorization_code"
					? new FileOAuthProvider({
							serverName: name,
							directory: join(this.agentDir, "mcp-oauth"),
							auth: server.auth,
							onRedirect: () => {},
						})
					: undefined,
		});
		void previous?.then((manager) => manager.close());
		return this.mcp;
	}

	prompt(text: string, signal?: AbortSignal, takeSteering?: () => string[], images?: NativeImage[]): Promise<void> {
		return this.run(text, signal, takeSteering, images);
	}

	private async run(
		text: string,
		signal?: AbortSignal,
		takeSteering?: () => string[],
		images?: NativeImage[],
	): Promise<void> {
		const model = this.currentModel();
		if (!model) throw new HttpError(400, "未配置模型。请先配置供应商凭据并选择模型。");
		this.controller = new AbortController();
		this.takeSteering = takeSteering;
		const onAbort = (): void => this.controller?.abort();
		signal?.addEventListener("abort", onAbort, { once: true });
		const user: NativeMessage = { role: "user", text, images, timestamp: Date.now() };
		const userMessage = chatMessage(user);
		this.emit("update", { type: "message.completed", message: userMessage });
		this.lastFailedTurn = { text, images };
		this.toolSideEffects = false;
		this.emittedDeltas = false;
		this.reviewCache.clear();
		let conversationOnly = isConversationOnly(text, !!images?.length);
		let gateway = new ModelGateway(
			this.modelRuntime,
			model,
			conversationOnly ? "off" : this.thinking,
			this.input.sessionId,
			this.input.cwd,
		);
		const history = this.promptHistory();
		this.messages.push(userMessage);
		let discovered: NativeResourceInfo[] = [];
		const prepareTools = async (): Promise<void> => {
			const mcp = await this.mcpTools();
			discovered = [
				...(await discoverResources(this.input.cwd)),
				...(await discoverAgentResources(this.agentDir)),
			].filter((resource, index, all) => all.findIndex((item) => item.filePath === resource.filePath) === index);
			this.resourcesLoaded = discovered;
			const workbenchTools = await createNativeWorkbenchTools({
				sessionId: this.input.sessionId,
				pluginDevelopment: this.input.pluginDevelopment,
				pluginWorkspaceId: this.input.pluginWorkspaceId,
				appPlugins: this.input.appPlugins,
				browser: this.input.browser,
				tools: this.input.tools,
				refreshAfterPluginChange: this.input.refreshAfterPluginChange,
			});
			const baseTools = this.input.pluginDevelopment
				? this.builtinTools.filter((tool) => ["read", "write", "edit", "ls"].includes(tool.name))
				: this.builtinTools;
			const callable = [
				...baseTools,
				...workbenchTools,
				...(this.input.pluginDevelopment
					? []
					: [
							...(this.input.tasks
								? [
										createTaskTrackedTestTool({
											tool: createTestRunnerTool({ cwd: this.input.cwd }),
											tasks: this.input.tasks,
											sessionId: this.input.sessionId,
											cwd: this.input.cwd,
										}),
									]
								: [createTestRunnerTool({ cwd: this.input.cwd })]),
							...(this.input.codeIndexFile
								? [createCodeSearchTool({ root: this.input.cwd, database: this.input.codeIndexFile })]
								: []),
							createLspDiagnosticsTool({
								root: this.input.cwd,
								agentDirectory: this.agentDir,
								clients: this.lspClients,
							}),
							createSubagentTool({
								sessionId: this.input.sessionId,
								cwd: this.input.cwd,
								gateway: new ModelGateway(
									this.modelRuntime,
									this.model!,
									this.thinking,
									`${this.input.sessionId}:subagent`,
									this.input.cwd,
								),
								workspace: this.workspace,
								tools: [...baseTools, ...workbenchTools],
							}),
						]),
				...(mcp?.tools ?? []),
				...(this.input.extensions?.tools() ?? []),
			];
			this.tools =
				process.env.ALLWEAVE_CODEMODE === "off"
					? callable
					: [
							...callable,
							createCodemodeNativeTool(callable, {
								authorize: (call) => this.authorizeNestedCall(call.name, call.input),
							}),
						];
		};
		this.tools = [];
		if (!conversationOnly) await prepareTools();
		const reserveTokens = Math.min(16_384, Math.max(512, Math.floor(model.contextWindow / 8)));
		const context = await buildContext({
			cwd: this.input.cwd,
			workspace: this.workspace,
			messages: history,
			tools: this.tools,
			conversationOnly,
			resources: discovered.map((resource) => ({ name: resource.name, description: resource.description })),
			maxTokens: model.contextWindow,
			reserveTokens,
			estimateScale: this.estimateScale,
			summarize: conversationOnly
				? undefined
				: async (dropped) => {
						const summarizer = new ModelGateway(
							this.modelRuntime,
							model,
							this.thinking,
							this.input.sessionId,
							this.input.cwd,
						);
						const summary = await summarizer.summarize(
							dropped,
							this.controller?.signal ?? new AbortController().signal,
						);
						return summary || `Earlier conversation was compacted (${dropped.length} messages).`;
					},
		});
		this.compactionCount += context.compacted;
		if (context.compacted) {
			this.emit("update", {
				type: "context.compacted",
				compaction: { dropped: context.dropped, estimatedTokens: context.estimatedTokens },
			});
		}
		let assistantId: string | undefined;
		let assistantText = "";
		let assistantThinking = "";
		let assistantDeltas = false;
		const assistantToolCalls: ChatToolCall[] = [];
		const assistantToolResults: ChatToolResult[] = [];
		this.emit("started", { type: "session.started" });
		const baseLength = this.messages.length;
		const loopPrefix = context.messages.length;
		const watchdogMs = Number(process.env.ALLWEAVE_RUN_TIMEOUT_MS ?? 1_800_000) || 1_800_000;
		let watchdog: ReturnType<typeof setTimeout> | undefined;
		let watchdogFired = false;
		const runtimeExtensions = this.input.extensions;
		let loopSystem = conversationOnly ? context.system : this.taskSystem(context.system);
		try {
			await Promise.race([
				runNativeLoop(
					{
						sessionId: this.input.sessionId,
						maxTurns: Number(process.env.ALLWEAVE_MAX_TURNS ?? 64) || 64,
						requestTimeoutMs: Number(process.env.ALLWEAVE_REQUEST_TIMEOUT_MS ?? 300_000) || 300_000,
						toolTimeoutMs: Number(process.env.ALLWEAVE_TOOL_TIMEOUT_MS ?? 120_000) || 120_000,
						beforeRequest: async ({ system, messages: turnMessages, tools: turnTools, keepFrom }) => {
							let changedTools = false;
							// A real request arriving as steering must not be trapped in the greeting path.
							if (
								conversationOnly &&
								turnMessages
									.slice(keepFrom)
									.some(
										(message) =>
											message.role === "user" && !isConversationOnly(message.text, !!message.images?.length),
									)
							) {
								conversationOnly = false;
								await prepareTools();
								turnTools = this.tools;
								gateway = new ModelGateway(
									this.modelRuntime,
									model,
									this.thinking,
									this.input.sessionId,
									this.input.cwd,
								);
								const taskContext = await buildContext({
									cwd: this.input.cwd,
									workspace: this.workspace,
									messages: turnMessages,
									tools: turnTools,
									resources: discovered,
								});
								system = this.taskSystem(taskContext.system);
								loopSystem = system;
								changedTools = true;
							}
							const scale = this.estimateScale;
							const systemEstimate = Math.ceil(estimateText(system) * scale);
							const toolsEstimate = Math.ceil(
								estimateText(turnTools.map((tool) => `${tool.name} ${tool.description}`).join("\n")) * scale,
							);
							const estimate = (list: NativeMessage[]): number =>
								estimateMessages(list, scale) + systemEstimate + toolsEstimate;
							if (fitsBudget(estimate(turnMessages), model.contextWindow, reserveTokens))
								return conversationOnly
									? { tools: [] }
									: changedTools
										? { tools: turnTools, system }
										: undefined;
							const messageBudget = Math.max(
								0,
								model.contextWindow - reserveTokens - systemEstimate - toolsEstimate,
							);
							const result = await compactMessages(turnMessages, {
								keepRecentTokens: messageBudget,
								keepFrom,
								estimateScale: scale,
								summarize: conversationOnly
									? undefined
									: async (dropped) => {
											const summarizer = new ModelGateway(
												this.modelRuntime,
												model,
												this.thinking,
												this.input.sessionId,
												this.input.cwd,
											);
											const summary = await summarizer.summarize(
												dropped,
												this.controller?.signal ?? new AbortController().signal,
											);
											return summary || `Earlier conversation was compacted (${dropped.length} messages).`;
										},
							});
							if (!result.compacted) {
								throw new NativeModelError(
									`context length exceeded (about ${estimate(turnMessages)} tokens for a ${model.contextWindow}-token window)`,
									{ kind: "context_length", retryable: false },
								);
							}
							this.compactionCount += 1;
							this.emit("update", {
								type: "context.compacted",
								compaction: { dropped: result.dropped, estimatedTokens: estimate(result.messages) },
							});
							if (!fitsBudget(estimate(result.messages), model.contextWindow, 0)) {
								throw new NativeModelError(
									`context length exceeded even after compaction (about ${estimate(result.messages)} tokens for a ${model.contextWindow}-token window)`,
									{ kind: "context_length", retryable: false },
								);
							}
							return {
								messages: result.messages,
								...(conversationOnly ? { tools: [] } : changedTools ? { tools: turnTools, system } : {}),
							};
						},
						cwd: this.input.cwd,
						get system() {
							return loopSystem;
						},
						gateway: { stream: (request) => gateway.stream(request) },
						tools: this.tools,
						workspace: this.workspace,
						get extensions() {
							return conversationOnly ? undefined : runtimeExtensions;
						},
						takeSteering: this.takeSteering,
						initialImages: images,
						signal: this.controller.signal,
						approve: async (call) => this.approve(call),
						onEvent: (event) => {
							if (event.type === "user.message") {
								const message: ChatMessage = {
									id: `user:${randomUUID()}`,
									role: "user",
									text: event.text ?? "",
									thinking: "",
									complete: true,
									timestamp: new Date().toISOString(),
								};
								this.messages.push({ ...message });
								this.emit("update", { type: "message.completed", message });
							} else if (event.type === "message.delta") {
								if (event.messageId && assistantId !== event.messageId) {
									assistantId = event.messageId;
									assistantText = "";
									assistantThinking = "";
								}
								assistantDeltas = true;
								assistantText += event.text ?? "";
								assistantThinking += event.thinking ?? "";
								this.emittedDeltas = true;
								this.emit("update", {
									type: "message.delta",
									message: {
										id: assistantId ?? `assistant:${randomUUID()}`,
										role: "assistant",
										text: assistantText,
										thinking: assistantThinking,
										complete: false,
										timestamp: new Date().toISOString(),
									},
								});
							} else if (event.type === "message.completed" && event.message) {
								if (!assistantDeltas || !assistantId) {
									assistantId = event.messageId;
									assistantText = "";
									assistantThinking = "";
								}
								assistantText = event.message.text;
								assistantThinking = event.message.thinking ?? "";
								assistantDeltas = false;
								this.emittedDeltas = false;
								for (const call of event.message.toolCalls ?? []) {
									assistantToolCalls.push({ id: call.id, name: call.name, input: call.input });
								}
								this.emit("update", {
									type: "message.completed",
									message: {
										id: assistantId ?? `assistant:${randomUUID()}`,
										role: "assistant",
										text: assistantText,
										thinking: assistantThinking,
										complete: true,
										timestamp: new Date(event.message.timestamp).toISOString(),
									},
								});
							} else if (event.type === "tool.started" && event.toolCall) {
								this.emit("update", {
									type: "tool.started",
									tool: {
										id: event.toolCall.id,
										name: event.toolCall.name,
										input: event.toolCall.input,
										status: "running",
										startedAt: new Date().toISOString(),
									},
								});
							} else if (event.type === "tool.completed" && event.toolCall) {
								const completed = event.toolCall;
								const definition = this.tools.find((candidate) => candidate.name === completed.name);
								if (!definition || !definition.readOnly) this.toolSideEffects = true;
								const tool: ToolCall = {
									id: event.toolCall.id,
									name: event.toolCall.name,
									input: event.toolCall.input,
									status: event.result?.isError ? "failed" : "completed",
									output: event.result?.content,
									durationMs: event.durationMs,
									startedAt: new Date().toISOString(),
								};
								assistantToolResults.push({
									toolCallId: event.toolCall.id,
									name: event.toolCall.name,
									output: event.result?.content,
									isError: event.result?.isError,
									timestamp: new Date().toISOString(),
								});
								this.emit("update", { type: "tool.completed", tool });
							}
						},
					},
					context.messages,
					text,
				),
				new Promise<never>((_, reject) => {
					watchdog = setTimeout(() => {
						watchdogFired = true;
						this.controller?.abort();
						reject(new RunDeadlineError(`run timed out after ${watchdogMs}ms`));
					}, watchdogMs);
				}),
			]);
			if (!this.controller.signal.aborted) {
				this.lastFailedTurn = undefined;
				this.toolSideEffects = false;
				this.messages.push({
					id: assistantId ?? `assistant:${randomUUID()}`,
					role: "assistant",
					text: assistantText,
					thinking: assistantThinking,
					complete: true,
					timestamp: new Date().toISOString(),
					...(assistantToolCalls.length ? { toolCalls: assistantToolCalls } : {}),
					...(assistantToolResults.length ? { toolResults: assistantToolResults } : {}),
				});
				const usage = gateway.lastUsage();
				if (usage) {
					this.tokens = {
						input: this.tokens.input + usage.input,
						output: this.tokens.output + usage.output,
						cacheRead:
							usage.cacheRead === undefined
								? this.tokens.cacheRead
								: (this.tokens.cacheRead ?? 0) + usage.cacheRead,
						cacheWrite:
							usage.cacheWrite === undefined
								? this.tokens.cacheWrite
								: (this.tokens.cacheWrite ?? 0) + usage.cacheWrite,
						total: this.tokens.total + usage.total,
						cost: usage.cost === undefined ? this.tokens.cost : (this.tokens.cost ?? 0) + usage.cost,
					};
					const observedInput = usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
					if (observedInput > 0 && context.estimatedTokens > 0) {
						const observed = observedInput / context.estimatedTokens;
						if (Number.isFinite(observed) && observed >= 0.25 && observed <= 4) {
							this.estimateScale = Math.min(2, Math.max(0.5, this.estimateScale * 0.7 + observed * 0.3));
							this.emit("update", { type: "session.updated", tokenScale: this.estimateScale });
						}
					}
				}
				const requestUsage = gateway.lastRequestUsage();
				if (requestUsage) {
					const used = requestUsage.input + (requestUsage.cacheRead ?? 0) + (requestUsage.cacheWrite ?? 0);
					this.emit("update", {
						type: "session.updated",
						context: {
							used,
							window: model.contextWindow,
							input: requestUsage.input,
							...(requestUsage.cacheRead === undefined ? {} : { cacheRead: requestUsage.cacheRead }),
							...(requestUsage.cacheWrite === undefined ? {} : { cacheWrite: requestUsage.cacheWrite }),
						},
					});
				}
				this.emit("ended", { type: "agent.status" });
			}
		} catch (error) {
			if (watchdogFired && !(error instanceof RunDeadlineError)) {
				throw new RunDeadlineError(`run timed out after ${watchdogMs}ms`);
			}
			if (error instanceof NativeLoopLimitError && error.history.length > 0) {
				const tail = error.history.slice(Math.min(loopPrefix, error.history.length));
				this.messages = [...this.messages.slice(0, Math.max(0, baseLength - 1)), ...this.loopTailToChat(tail)];
			} else if (this.emittedDeltas && assistantText) {
				// Keep the streamed prefix as an incomplete message so the user can
				// continue from it. Same-turn retries must discard it first.
				const partial: ChatMessage = {
					id: assistantId ?? `assistant:${randomUUID()}`,
					role: "assistant",
					text: assistantText,
					thinking: assistantThinking,
					complete: false,
					timestamp: new Date().toISOString(),
					...(assistantToolCalls.length ? { toolCalls: assistantToolCalls } : {}),
					...(assistantToolResults.length ? { toolResults: assistantToolResults } : {}),
				};
				this.messages.push(partial);
				this.emit("update", { type: "message.completed", message: partial });
			}
			this.emittedDeltas = false;
			throw error;
		} finally {
			if (watchdog !== undefined) clearTimeout(watchdog);
			signal?.removeEventListener("abort", onAbort);
			this.controller = undefined;
		}
	}

	private promptHistory(): NativeMessage[] {
		const recent = nativeHistory(this.messages);
		if (!this.compactedBase) return recent;
		return [...this.compactedBase, ...nativeHistory(this.messages.slice(this.compactedThrough))];
	}

	/** Convert loop history after a turn-limit error into persistable chat messages. */
	private loopTailToChat(tail: NativeMessage[]): ChatMessage[] {
		const out: ChatMessage[] = [];
		let current: ChatMessage | undefined;
		for (const message of tail) {
			if (message.role === "tool") {
				if (current && current.role === "assistant") {
					current.toolResults ??= [];
					current.toolResults.push({
						toolCallId: message.toolCallId ?? "",
						name: message.toolName ?? "",
						output: message.text,
						isError: message.isError,
						timestamp: new Date(message.timestamp).toISOString(),
					});
				}
				continue;
			}
			if (current) out.push(current);
			current = {
				...chatMessage(message),
				complete: true,
				...(message.role === "assistant" && message.toolCalls?.length
					? { toolCalls: message.toolCalls.map((call) => ({ id: call.id, name: call.name, input: call.input })) }
					: {}),
			};
		}
		if (current) out.push(current);
		return out;
	}

	/** Summarize the current history now and use the result for later prompts. */
	async compact(options: { keepRecentTokens?: number } = {}): Promise<{
		compacted: boolean;
		dropped: number;
		estimatedTokens: number;
	}> {
		const model = this.currentModel();
		if (!model) throw new HttpError(400, "未配置模型。请先配置供应商凭据并选择模型。");
		if (this.controller) throw new HttpError(409, "会话正在运行，无法压缩上下文");
		const history = this.promptHistory();
		const result = await compactMessages(history, {
			keepRecentTokens: options.keepRecentTokens ?? 20_000,
			estimateScale: this.estimateScale,
			summarize: async (dropped) => {
				const summarizer = new ModelGateway(
					this.modelRuntime,
					model,
					this.thinking,
					this.input.sessionId,
					this.input.cwd,
				);
				const summary = await summarizer.summarize(dropped, new AbortController().signal);
				return summary || `Earlier conversation was compacted (${dropped.length} messages).`;
			},
		});
		if (!result.compacted) {
			return { compacted: false, dropped: 0, estimatedTokens: estimateMessages(history) };
		}
		this.compactedBase = result.messages;
		this.compactedThrough = this.messages.length;
		await this.persistCompactionBase();
		this.compactionCount += 1;
		const estimatedTokens = estimateMessages(result.messages);
		this.emit("update", {
			type: "context.compacted",
			compaction: { dropped: result.dropped, estimatedTokens },
		});
		return { compacted: true, dropped: result.dropped, estimatedTokens };
	}

	private async approve(
		call: NativeToolCall,
	): Promise<boolean | string | { result: { content: string; isError?: boolean } }> {
		const mode = this.input.accessMode();
		const tool = this.tools.find((candidate) => candidate.name === call.name);
		const decision = decideToolAccess(tool, mode);
		if (decision.action === "allow") return true;
		if (decision.action === "deny") return decision.reason;
		let reviewReason: string | undefined;
		if (mode === "auto") {
			const review = await this.reviewToolCall("native", call.name, call.input);
			if (review.allowed) return true;
			reviewReason = review.reason;
		}
		const change = this.pendingChange(call);
		if (!change)
			return (await this.input.requestApproval(call.id, call.name, call.input, undefined, reviewReason)).approved;
		const answer = await this.input.requestApproval(call.id, call.name, call.input, change.display, reviewReason);
		if (!answer.approved) return "User denied this file change";
		if (!answer.hunks) return true;
		// Only some hunks were approved: write the result here and skip the tool.
		const selected = answer.hunks.filter((index) => change.hunks.some((hunk) => hunk.index === index));
		const content = applySelectedHunks(change.oldText, change.hunks, selected);
		if (content === change.oldText) return { result: { content: "没有可应用的改动（未选中任何片段）" } };
		await mkdir(dirname(change.path), { recursive: true });
		await writeFile(change.path, content, "utf8");
		this.toolSideEffects = true;
		return {
			result: {
				content: `已应用 ${selected.length}/${change.hunks.length} 个片段到 ${change.path}`,
			},
		};
	}

	/**
	 * Ask the same model as the agent whether one tool call may run unattended.
	 * Reviews run only in auto mode; a failed or unparsable review is conservative.
	 */
	private async reviewToolCall(source: "native" | "codemode", name: string, input: unknown): Promise<ReviewDecision> {
		if (this.input.accessMode() !== "auto") return { allowed: true };
		const key = `${source}:${name}:${JSON.stringify(input)}`;
		const cached = this.reviewCache.get(key);
		if (cached) return cached;
		const model = this.currentModel();
		if (!model) {
			const decision = { allowed: false, reason: "没有可用的模型来完成自动审查" };
			this.reviewCache.set(key, decision);
			return decision;
		}
		const task = this.messages.findLast((message) => message.role === "user")?.text.slice(0, 1000) ?? "";
		const description = this.tools.find((tool) => tool.name === name)?.description ?? "";
		const payload = JSON.stringify({
			source,
			tool: name,
			description,
			task,
			input,
		}).slice(0, 12_000);
		const gateway = new ModelGateway(
			this.modelRuntime,
			model,
			"off",
			`${this.input.sessionId}:review`,
			this.input.cwd,
		);
		let text = "";
		try {
			const signal = this.controller?.signal ?? new AbortController().signal;
			for await (const event of gateway.stream({
				system: `You are the automatic tool-call reviewer of a local coding agent working in ${this.input.cwd}. Decide whether one proposed tool call may run without asking the user. Reply with JSON only: {"allow": true|false, "reason": "short reason in Chinese"}. Allow routine reads, builds, tests, formatting, and edits inside the workspace that serve the user's current request. Deny destructive or irreversible actions, operations outside the workspace, credential or secret access, publishing, installing global software, network exfiltration, or anything unrelated to the request. When unsure, deny.`,
				messages: [{ role: "user", text: payload, timestamp: Date.now() }],
				tools: [],
				signal,
			})) {
				if (event.type === "text") text += event.delta;
			}
		} catch (error) {
			const aborted = this.controller?.signal.aborted === true;
			const decision = {
				allowed: false,
				reason: aborted
					? "用户停止了运行"
					: `自动审查失败：${error instanceof Error ? error.message : String(error)}`,
			};
			this.reviewCache.set(key, decision);
			return decision;
		}
		const decision = parseReview(text);
		this.reviewCache.set(key, decision);
		return decision;
	}

	/** Authorize one tool call made inside a codemode script (PTC inner call). */
	private async authorizeNestedCall(name: string, input: Record<string, unknown>): Promise<ReviewDecision> {
		if (this.input.accessMode() !== "auto") return { allowed: true };
		const review = await this.reviewToolCall("codemode", name, input);
		if (review.allowed) return review;
		const answer = await this.input.requestApproval(
			`codemode:${randomUUID()}`,
			name,
			input,
			undefined,
			review.reason,
		);
		if (answer.approved) return { allowed: true };
		return { allowed: false, reason: review.reason ?? "用户拒绝了这次调用" };
	}

	/** The file change a write or edit would perform, for hunk-level review. */
	private pendingChange(
		call: NativeToolCall,
	): { path: string; oldText: string; hunks: LineHunk[]; display: ApprovalHunk[] } | undefined {
		if (call.name !== "write" && call.name !== "edit") return undefined;
		const input = call.input as { path?: unknown; content?: unknown; oldText?: unknown; newText?: unknown };
		if (typeof input.path !== "string") return undefined;
		const path = resolve(this.input.cwd, input.path);
		const projectRelative = relative(this.input.cwd, path);
		if (projectRelative.startsWith("..") || isAbsolute(projectRelative)) return undefined;
		let oldText = "";
		try {
			oldText = readFileSync(path, "utf8");
		} catch {
			oldText = "";
		}
		let newText: string | undefined;
		if (call.name === "write" && typeof input.content === "string") newText = input.content;
		if (call.name === "edit" && typeof input.oldText === "string" && typeof input.newText === "string") {
			// Mirror the edit tool: replace the first occurrence only.
			const index = oldText.indexOf(input.oldText);
			if (index >= 0)
				newText = oldText.slice(0, index) + input.newText + oldText.slice(index + input.oldText.length);
		}
		if (newText === undefined) return undefined;
		const hunks = lineHunks(oldText, newText);
		if (hunks.length === 0) return undefined;
		return { path, oldText, hunks, display: approvalHunks(oldText, newText, projectRelative || input.path) };
	}

	abort(): Promise<void> {
		this.controller?.abort();
		void this.mcp?.then((manager) => manager.close());
		return Promise.resolve();
	}

	usage(): RuntimeUsage {
		return this.tokens;
	}
	compactions(): number {
		return this.compactionCount;
	}
	subscribe(listener: (event: RuntimeEvent) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
	selectedModel(): RuntimeModel | undefined {
		const model = this.currentModel();
		return model
			? {
					id: model.id,
					provider: model.provider,
					name: model.name,
					reasoning: model.reasoning,
					contextWindow: model.contextWindow,
				}
			: undefined;
	}
	thinkingLevel(): ThinkingLevel {
		return this.thinking;
	}
	async setModel(provider: string, modelId: string, thinkingLevel?: ThinkingLevel): Promise<void> {
		const model = this.modelRuntime.getModel(provider, modelId);
		if (!model) throw new HttpError(400, "模型不可用");
		this.model = model;
		if (thinkingLevel) this.thinking = thinkingLevel;
	}
	async listModels(): Promise<ModelOption[]> {
		return this.modelRuntime.getModels().map(modelOption);
	}
	resources(): Resources {
		return {
			skills: this.resourcesLoaded
				.filter((resource) => resource.kind === "skill")
				.map((resource) => ({
					name: resource.name,
					description: resource.description,
					filePath: resource.filePath,
					status: "loaded" as const,
				})),
			extensions: [],
			diagnostics: [],
		};
	}
	async navigate(message: ChatMessage, role: "user" | "assistant"): Promise<BranchOutcome> {
		const index = this.messages.findIndex((entry) => entry.id === message.id);
		if (index < 0) throw new HttpError(409, "消息不在当前原生会话中");
		const cut = index + (role === "assistant" ? 1 : 0);
		const toolIds = this.messages
			.slice(cut)
			.flatMap((entry) => entry.toolResults?.map((result) => result.toolCallId) ?? []);
		this.messages = this.messages.slice(0, cut);
		this.compactedBase = undefined;
		this.compactedThrough = 0;
		await this.persistCompactionBase();
		return { editorText: message.text, toolIds, usage: this.usage() };
	}
	failedTurn(): { text: string; images?: NativeImage[] } | undefined {
		return this.lastFailedTurn;
	}

	hasToolSideEffects(): boolean {
		return this.toolSideEffects;
	}

	rewindFailedTurn(): ChatMessage[] {
		const index = this.messages.findLastIndex((message) => message.role === "user");
		this.messages = index < 0 ? [] : this.messages.slice(0, index);
		this.compactedBase = undefined;
		this.compactedThrough = 0;
		void this.persistCompactionBase();
		this.lastFailedTurn = undefined;
		this.toolSideEffects = false;
		this.emittedDeltas = false;
		return [...this.messages];
	}

	async dispose(): Promise<void> {
		this.controller?.abort();
		void this.mcp?.then((manager) => manager.close());
		for (const client of this.lspClients.values()) void client.dispose();
		this.lspClients.clear();
	}
	modelFallbackMessage(): string | undefined {
		return undefined;
	}
}
