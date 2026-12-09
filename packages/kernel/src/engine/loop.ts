import { randomUUID } from "node:crypto";
import {
	type AgentContext,
	type AgentEvent,
	type AgentLoopConfig,
	type AgentMessage,
	type AgentTool,
	runAgentLoop,
	type StreamFn,
} from "@earendil-works/pi-agent-core";
import {
	type AssistantMessage,
	createAssistantMessageEventStream,
	type JsonObject,
	type Message,
	type Model,
	type TextContent,
	type ToolResultMessage,
	type Usage,
} from "@earendil-works/pi-ai";
import type { ExtensionRegistry } from "../extensions/registry.ts";
import { LocalWorkspace } from "../workspace/local.ts";
import { isRetryable, retryDelay, sleep } from "./retry.ts";
import type {
	NativeLoopEvent,
	NativeLoopOptions,
	NativeMessage,
	NativeModelResult,
	NativeTool,
	NativeToolCall,
	NativeToolResult,
	NativeWorkspace,
} from "./types.ts";
import { NativeLoopLimitError, NativeModelError } from "./types.ts";

const DEFAULT_MAX_TURNS = 64;
const DEFAULT_REQUEST_TIMEOUT_MS = 300_000;
const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
const MAX_RETRIES = 2;
const MAX_TOOL_OUTPUT = 120_000;
const MODEL_ID = "allweave-native";
const PROVIDER_ID = "allweave";

function toolResultText(result: NativeToolResult): string {
	return result.isError ? `Error: ${result.content}` : result.content;
}

function stableValue(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
	if (typeof value === "object" && value !== null) {
		const record = value as Record<string, unknown>;
		return `{${Object.keys(record)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${stableValue(record[key])}`)
			.join(",")}}`;
	}
	return JSON.stringify(value) ?? String(value);
}

function callSignature(call: NativeToolCall): string {
	return `${call.name}:${stableValue(call.input)}`;
}

function zeroUsage(): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function piUsage(result: NativeModelResult): Usage {
	const usage = result.usage;
	if (!usage) return zeroUsage();
	return {
		input: usage.input,
		output: usage.output,
		cacheRead: usage.cacheRead ?? 0,
		cacheWrite: usage.cacheWrite ?? 0,
		totalTokens: usage.total,
		cost: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			total: usage.cost ?? 0,
		},
	};
}

function nativeAssistant(message: AssistantMessage): NativeMessage {
	const text = message.content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("");
	const thinking = message.content
		.filter((block) => block.type === "thinking")
		.map((block) => block.thinking)
		.join("");
	const toolCalls = message.content
		.filter((block) => block.type === "toolCall")
		.map((block) => ({
			id: block.id,
			name: block.name,
			input: block.arguments as Record<string, unknown>,
		}));
	return {
		role: "assistant",
		text,
		thinking: thinking || undefined,
		...(toolCalls.length ? { toolCalls } : {}),
		timestamp: message.timestamp || Date.now(),
	};
}

function textContent(text: string): TextContent {
	return { type: "text", text };
}

function nativeContent(
	message: NativeMessage,
): string | Array<TextContent | { type: "image"; data: string; mimeType: string }> {
	const images = (message.images ?? [])
		.filter((image) => image.data)
		.map((image) => ({ type: "image" as const, data: image.data ?? "", mimeType: image.mimeType }));
	if (images.length === 0) return message.text;
	return [textContent(message.text), ...images];
}

/** Convert a kernel message to the Pi transcript shape. Images without inline data stay in the gateway request. */
function toPiMessage(message: NativeMessage): Message {
	if (message.role === "user") {
		return { role: "user", content: nativeContent(message), timestamp: message.timestamp };
	}
	if (message.role === "assistant") {
		const content: AssistantMessage["content"] = [];
		if (message.thinking) content.push({ type: "thinking", thinking: message.thinking });
		if (message.text) content.push(textContent(message.text));
		for (const call of message.toolCalls ?? []) {
			content.push({
				type: "toolCall",
				id: call.id,
				name: call.name,
				arguments: call.input as unknown as JsonObject,
			});
		}
		return {
			role: "assistant",
			content,
			api: MODEL_ID,
			provider: PROVIDER_ID,
			model: MODEL_ID,
			usage: zeroUsage(),
			stopReason: message.toolCalls?.length ? "toolUse" : "stop",
			timestamp: message.timestamp,
		};
	}
	return {
		role: "toolResult",
		toolCallId: message.toolCallId ?? "",
		toolName: message.toolName ?? "",
		content: [textContent(message.text)],
		isError: message.isError === true,
		timestamp: message.timestamp,
	};
}

function toPiToolResult(result: NativeToolResult): {
	content: Array<TextContent | { type: "image"; data: string; mimeType: string }>;
	details: undefined;
	isError: boolean;
} {
	const content: Array<TextContent | { type: "image"; data: string; mimeType: string }> = [
		textContent(result.content),
	];
	for (const image of result.images ?? []) {
		if (image.data) content.push({ type: "image", data: image.data, mimeType: image.mimeType });
	}
	return { content, details: undefined, isError: result.isError === true };
}

function textOfContent(content: ToolResultMessage["content"]): string {
	return content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("");
}

async function executeWithTimeout(
	tool: NativeTool,
	call: NativeToolCall,
	context: { sessionId: string; cwd: string; workspace: NativeWorkspace; signal: AbortSignal },
	extensions: ExtensionRegistry | undefined,
	timeoutMs: number,
): Promise<{ result: NativeToolResult; durationMs: number }> {
	const started = performance.now();
	let result: NativeToolResult;
	try {
		const derived = AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)]);
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			result = await Promise.race([
				tool.execute(call.input, { ...context, signal: derived }),
				new Promise<NativeToolResult>((resolve) => {
					timer = setTimeout(
						() =>
							resolve({
								content: `Tool ${call.name} timed out after ${timeoutMs}ms`,
								isError: true,
							}),
						timeoutMs,
					);
				}),
			]);
		} finally {
			if (timer !== undefined) clearTimeout(timer);
		}
	} catch (error) {
		result = { content: error instanceof Error ? error.message : String(error), isError: true };
	}
	if (extensions) {
		const patch = await extensions.toolResult({ sessionId: context.sessionId, toolCall: call, result });
		if (patch.content !== undefined) result.content = patch.content;
		if (patch.isError !== undefined) result.isError = patch.isError;
	}
	if (result.content.length > MAX_TOOL_OUTPUT) {
		const path = await context.workspace.spill?.(result.content);
		result.content = `${result.content.slice(0, MAX_TOOL_OUTPUT)}

[output truncated; full output: ${path ?? "unavailable"}]`;
	}
	return { result, durationMs: Math.round(performance.now() - started) };
}

/** Minimal Pi model descriptor. The real provider request is owned by the kernel gateway. */
function loopModel(): Model<string> {
	return {
		id: MODEL_ID,
		name: MODEL_ID,
		api: MODEL_ID,
		provider: PROVIDER_ID,
		baseUrl: "",
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 0,
		maxTokens: 0,
		reasoning: true,
	};
}

function emptyAssistant(): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: MODEL_ID,
		provider: PROVIDER_ID,
		model: MODEL_ID,
		usage: zeroUsage(),
		stopReason: "pending",
		timestamp: Date.now(),
	};
}

function finalAssistant(result: NativeModelResult): AssistantMessage {
	const content: AssistantMessage["content"] = [];
	if (result.thinking) content.push({ type: "thinking", thinking: result.thinking });
	if (result.text) content.push(textContent(result.text));
	for (const call of result.toolCalls) {
		content.push({
			type: "toolCall",
			id: call.id,
			name: call.name,
			arguments: call.input as unknown as JsonObject,
		});
	}
	return {
		...emptyAssistant(),
		content,
		usage: piUsage(result),
		stopReason: result.stopReason,
		timestamp: Date.now(),
	};
}

function errorAssistant(error: unknown, aborted: boolean): AssistantMessage {
	return {
		...emptyAssistant(),
		stopReason: aborted ? "aborted" : "error",
		errorMessage: error instanceof Error ? error.message : String(error),
		timestamp: Date.now(),
	};
}

/**
 * Runs one prompt to completion: Pi's agent loop owns turns and tool scheduling;
 * the kernel supplies the model gateway, approval, workspace and extension hooks.
 */
export async function runNativeLoop(
	options: NativeLoopOptions,
	history: NativeMessage[],
	prompt: string,
): Promise<NativeMessage[]> {
	if (options.signal.aborted) throw new Error("aborted");
	const workspace = options.workspace ?? new LocalWorkspace(options.cwd);
	const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;
	const toolTimeoutMs = options.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
	const maxRetries = options.maxRetries ?? MAX_RETRIES;
	const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

	const userPrompt: NativeMessage = {
		role: "user",
		text: prompt,
		images: options.initialImages,
		timestamp: Date.now(),
	};
	const messages: NativeMessage[] = [...history, userPrompt];
	let system = options.system;
	let tools = new Map(options.tools.map((tool) => [tool.name, tool]));
	let extensions = options.extensions;
	const inputOverrides = new Map<string, Record<string, unknown>>();
	const resultsById = new Map<string, { result: NativeToolResult; durationMs: number }>();
	const startedIds = new Set<string>();
	const callsById = new Map<string, NativeToolCall>();
	const signatureTurns = new Map<string, number[]>();
	let activeAssistantId = `assistant:${randomUUID()}`;
	let lastText = "";
	let lastToolCalls: NativeToolCall[] = [];
	let turnIndex = -1;
	let turnStartIndex = messages.length;
	let toolFreeAttempts = 0;
	let stoppedReason: "turn_limit" | undefined;
	let stoppedError: unknown;
	let streamError: unknown;
	let repeatedTurns: { turns: number; calls: NativeToolCall[] } | undefined;

	const currentTools = (): NativeTool[] => [...tools.values()];

	const piContext = (): AgentContext => ({
		messages: [{ role: "system", content: system, timestamp: Date.now() }, ...messages.map(toPiMessage)],
		tools: currentTools().map(
			(tool): AgentTool => ({
				name: tool.name,
				label: tool.name,
				description: tool.description,
				parameters: tool.parameters as AgentTool["parameters"],
				executionMode: tool.readOnly ? "parallel" : "sequential",
				execute: async (toolCallId, params, signal) => {
					const input = inputOverrides.get(toolCallId) ?? (params as Record<string, unknown>);
					const call: NativeToolCall = { id: toolCallId, name: tool.name, input };
					const approval = tool.readOnly ? true : options.approve ? await options.approve(call) : true;
					let executed: { result: NativeToolResult; durationMs: number };
					if (approval !== true) {
						executed =
							typeof approval === "object"
								? { result: approval.result, durationMs: 0 }
								: {
										result: {
											content:
												typeof approval === "string" ? approval : "User denied or cancelled this tool call",
											isError: true,
										},
										durationMs: 0,
									};
					} else {
						executed = await executeWithTimeout(
							tool,
							call,
							{ sessionId: options.sessionId, cwd: options.cwd, workspace, signal: signal ?? options.signal },
							extensions,
							toolTimeoutMs,
						);
					}
					resultsById.set(toolCallId, executed);
					return toPiToolResult(executed.result);
				},
			}),
		),
	});

	const streamRequest = async (signal: AbortSignal): Promise<NativeModelResult> => {
		const request = {
			system,
			messages: [...messages],
			tools: currentTools(),
			signal,
		};
		for (let attempt = 0; ; attempt++) {
			let text = "";
			let thinking = "";
			let result: NativeModelResult | undefined;
			let emitted = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const iterator = options.gateway.stream(request)[Symbol.asyncIterator]();
			try {
				const deadline =
					requestTimeoutMs > 0
						? new Promise<never>((_, reject) => {
								timer = setTimeout(() => {
									void iterator.return?.();
									reject(
										new NativeModelError(`model request timed out after ${requestTimeoutMs}ms`, {
											kind: "network",
											retryable: true,
										}),
									);
								}, requestTimeoutMs);
							})
						: undefined;
				for (;;) {
					const next =
						deadline === undefined ? await iterator.next() : await Promise.race([iterator.next(), deadline]);
					if (next.done) break;
					const event = next.value;
					if (event.type === "text") {
						text += event.delta;
						if (event.delta) {
							emitted = true;
							options.onEvent({ type: "message.delta", messageId: activeAssistantId, text: event.delta });
						}
					} else if (event.type === "thinking") {
						thinking += event.delta;
						if (event.delta) {
							emitted = true;
							options.onEvent({ type: "message.delta", messageId: activeAssistantId, thinking: event.delta });
						}
					} else if (event.type === "done") {
						result = event.result;
					} else {
						throw new Error(event.error);
					}
				}
				if (!result) throw new Error("model stream ended without a result");
				return {
					...result,
					text: result.text || text,
					thinking: result.thinking || thinking,
				};
			} catch (error) {
				if (signal.aborted || emitted || attempt >= maxRetries || !isRetryable(error)) throw error;
				await sleep(retryDelay(attempt, options.retryBaseMs), signal);
			} finally {
				if (timer !== undefined) clearTimeout(timer);
			}
		}
	};

	const streamFn: StreamFn = () => {
		const stream = createAssistantMessageEventStream();
		activeAssistantId = `assistant:${randomUUID()}`;
		const partial = emptyAssistant();
		stream.push({ type: "start", partial });
		void (async () => {
			try {
				const result = await streamRequest(options.signal);
				if (result.stopReason === "error" || result.stopReason === "aborted") {
					const error = new NativeModelError(`model stopped with ${result.stopReason}`, {
						kind: result.stopReason === "aborted" ? "aborted" : "provider",
						retryable: false,
					});
					streamError = error;
					stream.push({
						type: "error",
						reason: result.stopReason,
						error: errorAssistant(error, result.stopReason === "aborted"),
					});
					return;
				}
				stream.push({ type: "done", reason: result.stopReason, message: finalAssistant(result) });
			} catch (error) {
				streamError = error;
				const aborted = options.signal.aborted;
				stream.push({
					type: "error",
					reason: aborted ? "aborted" : "error",
					error: errorAssistant(error, aborted),
				});
			}
		})();
		return stream;
	};

	const config: AgentLoopConfig = {
		model: loopModel(),
		convertToLlm: (agentMessages) => agentMessages as Message[],
		toolExecution: "parallel",
		getSteeringMessages: async () => {
			turnStartIndex = messages.length;
			const texts = options.takeSteering?.() ?? [];
			const injected: AgentMessage[] = [];
			for (const text of texts) {
				if (!text) continue;
				const message: NativeMessage = { role: "user", text, timestamp: Date.now() };
				messages.push(message);
				options.onEvent({ type: "user.message", text });
				injected.push(toPiMessage(message));
			}
			return injected;
		},
		prepareRequest: async () => {
			extensions = options.extensions;
			for (const tool of extensions?.tools() ?? []) tools.set(tool.name, tool);
			let nextSystem = options.system;
			if (toolFreeAttempts > 0) {
				nextSystem = `${nextSystem}\n\n本轮没有可用工具。直接回复用户，不要执行或声称执行了任何操作。`;
			}
			const patch = await extensions?.context({ sessionId: options.sessionId, system: nextSystem, messages });
			if (patch?.system !== undefined) nextSystem = patch.system;
			let nextMessages = messages;
			if (patch?.messages) {
				nextMessages = patch.messages;
				messages.length = 0;
				messages.push(...nextMessages);
				nextMessages = messages;
			}
			if (options.beforeRequest) {
				const updated = await options.beforeRequest({
					system: nextSystem,
					messages: nextMessages,
					tools: currentTools(),
					keepFrom: turnStartIndex,
				});
				if (updated?.system !== undefined) nextSystem = updated.system;
				if (updated?.tools) tools = new Map(updated.tools.map((tool) => [tool.name, tool]));
				if (updated?.messages) {
					messages.length = 0;
					messages.push(...updated.messages);
					nextMessages = messages;
				}
			}
			system = nextSystem;
			return { context: piContext() };
		},
		beforeToolCall: async ({ toolCall, args }) => {
			const tool = tools.get(toolCall.name);
			if (!tool || !extensions) return undefined;
			const decision = await extensions.toolCall({
				sessionId: options.sessionId,
				toolCall: { id: toolCall.id, name: toolCall.name, input: args as Record<string, unknown> },
				tool,
			});
			if (decision && "block" in decision) return { block: true, reason: decision.reason };
			if (decision && "input" in decision) inputOverrides.set(toolCall.id, decision.input);
			return undefined;
		},
		finishTurn: async ({ message }) => {
			if (options.signal.aborted) return { action: "end" };
			const assistant = nativeAssistant(message as AssistantMessage);
			lastText = assistant.text;
			lastToolCalls = assistant.toolCalls ?? [];
			turnIndex += 1;
			const completed = turnIndex + 1;
			if (lastToolCalls.length === 0) return { action: "end" };
			if (currentTools().length === 0) {
				toolFreeAttempts += 1;
				if (toolFreeAttempts > 1) {
					stoppedError = new NativeModelError("模型连续请求不可用工具，已阻止执行。请重试。", {
						kind: "provider",
						retryable: false,
					});
					return { action: "end" };
				}
			}
			if (repeatedToolLimit(lastToolCalls, turnIndex)) {
				repeatedTurns = { turns: turnIndex + 1, calls: lastToolCalls };
				return { action: "end" };
			}
			if (completed >= maxTurns) {
				stoppedReason = "turn_limit";
				return { action: "end" };
			}
			return undefined;
		},
	};

	const repeatedToolLimit = (calls: NativeToolCall[], turn: number): NativeLoopLimitError | undefined => {
		for (const call of calls) {
			const signature = callSignature(call);
			const turns = (signatureTurns.get(signature) ?? []).filter((entry) => turn - entry < 6);
			turns.push(turn);
			signatureTurns.set(signature, turns);
			if (turns.length < 3) continue;
			return new NativeLoopLimitError({
				turns: turn + 1,
				lastText,
				lastToolCalls: calls,
				canContinue: false,
				reason: "repeated_tool_call",
				history: [...messages],
			});
		}
		return undefined;
	};

	const emit = async (event: AgentEvent): Promise<void> => {
		switch (event.type) {
			case "turn_start": {
				extensions = options.extensions;
				for (const tool of extensions?.tools() ?? []) tools.set(tool.name, tool);
				await extensions?.run("turn_start", {
					sessionId: options.sessionId,
					turn: turnIndex + 1,
					messages: [...messages],
				});
				return;
			}
			case "message_start": {
				if (event.message.role === "assistant") activeAssistantId = `assistant:${randomUUID()}`;
				return;
			}
			case "message_end": {
				if (event.message.role !== "assistant") return;
				const assistant = event.message as AssistantMessage;
				if (assistant.stopReason === "error" || assistant.stopReason === "aborted") return;
				const message = nativeAssistant(assistant);
				messages.push(message);
				options.onEvent({ type: "message.completed", messageId: activeAssistantId, message });
				await extensions?.run("message_end", { sessionId: options.sessionId, message });
				return;
			}
			case "tool_execution_start": {
				// A tool-free turn must not surface calls the product deliberately hid.
				if (tools.size === 0) return;
				const call: NativeToolCall = {
					id: event.toolCallId,
					name: event.toolName,
					input: event.args as Record<string, unknown>,
				};
				startedIds.add(event.toolCallId);
				callsById.set(event.toolCallId, call);
				options.onEvent({ type: "tool.started", toolCall: call });
				return;
			}
			case "tool_execution_end": {
				if (!startedIds.delete(event.toolCallId)) return;
				const call = callsById.get(event.toolCallId) ?? { id: event.toolCallId, name: event.toolName, input: {} };
				const executed = resultsById.get(event.toolCallId);
				const result = executed?.result ?? { content: String(event.result ?? ""), isError: event.isError };
				options.onEvent({
					type: "tool.completed",
					toolCall: call,
					result,
					durationMs: executed?.durationMs ?? event.durationMs,
				});
				return;
			}
			case "turn_end": {
				for (const result of event.toolResults) {
					const executed = resultsById.get(result.toolCallId);
					const text = executed?.result.content ?? textOfContent(result.content);
					const images = executed?.result.images;
					messages.push({
						role: "tool",
						text: toolResultText({ content: text, isError: result.isError }),
						toolCallId: result.toolCallId,
						toolName: result.toolName,
						isError: result.isError,
						...(images?.length ? { images } : {}),
						timestamp: result.timestamp,
					});
				}
				await extensions?.run("turn_end", {
					sessionId: options.sessionId,
					turn: turnIndex,
					messages: [...messages],
				});
				return;
			}
			default:
				return;
		}
	};

	try {
		await runAgentLoop(
			[{ role: "user", content: nativeContent(userPrompt), timestamp: userPrompt.timestamp }],
			piContext(),
			config,
			emit,
			options.signal,
			streamFn,
		);
	} catch (error) {
		if (options.signal.aborted && streamError === undefined) return messages;
		throw error;
	}
	if (streamError) throw streamError;
	if (options.signal.aborted) return messages;
	if (stoppedError) throw stoppedError;
	if (repeatedTurns) {
		throw new NativeLoopLimitError({
			turns: repeatedTurns.turns,
			lastText,
			lastToolCalls: repeatedTurns.calls,
			canContinue: false,
			reason: "repeated_tool_call",
			history: [...messages],
		});
	}
	if (stoppedReason === "turn_limit") {
		throw new NativeLoopLimitError({
			turns: maxTurns,
			lastText,
			lastToolCalls,
			canContinue: true,
			history: [...messages],
		});
	}
	return messages;
}

export type { NativeLoopEvent };
