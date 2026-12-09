import type { ExtensionRegistry } from "../extensions/registry.ts";

/** Minimal native model/tool contracts. They intentionally avoid runtime-specific types. */

export interface NativeToolCall {
	id: string;
	name: string;
	input: Record<string, unknown>;
}

export interface NativeImage {
	name: string;
	mimeType: string;
	/** Workspace-relative path loaded only when the provider request is built. */
	path?: string;
	/** Legacy inline payload. New messages must use `path`. */
	data?: string;
}

export interface NativeMessage {
	role: "user" | "assistant" | "tool";
	text: string;
	images?: NativeImage[];
	thinking?: string;
	toolCalls?: NativeToolCall[];
	toolCallId?: string;
	toolName?: string;
	isError?: boolean;
	timestamp: number;
}

export interface NativeUsage {
	input: number;
	output: number;
	cacheRead?: number;
	cacheWrite?: number;
	total: number;
	cost?: number;
}

export interface NativeModelRequest {
	system: string;
	messages: NativeMessage[];
	tools: NativeTool[];
	signal: AbortSignal;
}

export interface NativeModelResult {
	text: string;
	thinking: string;
	toolCalls: NativeToolCall[];
	stopReason: "stop" | "length" | "toolUse" | "error" | "aborted";
	usage?: NativeUsage;
}

export type NativeModelEvent =
	| { type: "text"; delta: string }
	| { type: "thinking"; delta: string }
	| { type: "done"; result: NativeModelResult }
	| { type: "error"; error: string };

export type NativeModelErrorKind = "auth" | "rate_limit" | "context_length" | "network" | "aborted" | "provider";

/** A classified model failure. Adapters raise it so the kernel can decide whether to retry. */
export class NativeModelError extends Error {
	readonly kind: NativeModelErrorKind;
	readonly retryable: boolean;
	readonly status: number | undefined;

	constructor(
		message: string,
		options: { kind: NativeModelErrorKind; retryable: boolean; status?: number; cause?: unknown },
	) {
		super(message);
		this.name = "NativeModelError";
		this.kind = options.kind;
		this.retryable = options.retryable;
		this.status = options.status;
		if (options.cause !== undefined) this.cause = options.cause;
	}
}

/** Raised when a run exceeds the configured per-run turn budget. Recoverable: the caller may continue. */
export class NativeLoopLimitError extends Error {
	readonly kind = "turn_limit";
	readonly turns: number;
	readonly lastText: string;
	readonly lastToolCalls: NativeToolCall[];
	readonly canContinue: boolean;
	readonly reason: "turn_limit" | "repeated_tool_call";
	/** Full loop history including completed tool calls, so a retry can continue without repeating work. */
	readonly history: NativeMessage[];

	constructor(options: {
		turns: number;
		lastText: string;
		lastToolCalls: NativeToolCall[];
		canContinue?: boolean;
		reason?: "turn_limit" | "repeated_tool_call";
		history?: NativeMessage[];
	}) {
		super(
			options.reason === "repeated_tool_call"
				? "Repeated identical tool calls detected; stopped to prevent a loop"
				: `Turn limit reached after ${options.turns} turns`,
		);
		this.name = "NativeLoopLimitError";
		this.turns = options.turns;
		this.lastText = options.lastText;
		this.lastToolCalls = options.lastToolCalls;
		this.canContinue = options.canContinue ?? true;
		this.reason = options.reason ?? "turn_limit";
		this.history = options.history ?? [];
	}
}

/** The only model dependency of the native loop. Adapters implement it. */
export interface NativeModelGateway {
	stream(request: NativeModelRequest): AsyncIterable<NativeModelEvent>;
}

/** Filesystem boundary shared by tools. Paths returned by resolve() are absolute and contained. */
export interface NativeWorkspace {
	readonly root: string;
	resolve(input: string, allowMissing?: boolean): Promise<string>;
	read(path: string): Promise<string>;
	write(path: string, content: string): Promise<void>;
	/** Persist oversized tool output and return a readable path. */
	spill?(content: string): Promise<string>;
}

export interface NativeToolResult {
	content: string;
	isError?: boolean;
	/** Image content produced by the tool (screenshots, MCP image blocks). */
	images?: NativeImage[];
}

export interface NativeToolContext {
	sessionId: string;
	cwd: string;
	workspace: NativeWorkspace;
	signal: AbortSignal;
}

export interface NativeTool {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
	readOnly: boolean;
	execute(input: Record<string, unknown>, context: NativeToolContext): Promise<NativeToolResult>;
}

export interface NativeLoopEvent {
	type: "message.delta" | "message.completed" | "tool.started" | "tool.completed" | "user.message";
	messageId?: string;
	message?: NativeMessage;
	text?: string;
	toolCall?: NativeToolCall;
	result?: NativeToolResult;
	durationMs?: number;
	thinking?: string;
}

export interface NativeLoopOptions {
	initialImages?: NativeImage[];
	signal: AbortSignal;
	sessionId: string;
	cwd: string;
	system: string;
	gateway: NativeModelGateway;
	tools: NativeTool[];
	/** Defaults to a local workspace rooted at cwd. */
	workspace?: NativeWorkspace;
	/** Returns false when a write-capable tool is denied. Read-only tools are not asked. */
	/**
	 * Approval hook. `true` runs the tool, a string denies it with that reason, and
	 * `{ result }` lets the host perform the action itself (for example a partial
	 * write where only some hunks were approved).
	 */
	approve?: (call: NativeToolCall) => Promise<boolean | string | { result: NativeToolResult }>;
	maxTurns?: number;
	maxRetries?: number;
	retryBaseMs?: number;
	extensions?: ExtensionRegistry;
	/** Injected at turn boundaries; never starts a new model request by itself. */
	takeSteering?: () => string[];
	/** Called before each request to compact context or replace the available tool set (an empty set forbids tools). */
	beforeRequest?: (info: {
		system: string;
		messages: NativeMessage[];
		tools: NativeTool[];
		/** Index of the current turn's prompt message; compaction must keep it and its tool pairs. */
		keepFrom: number;
	}) => Promise<{ system?: string; messages?: NativeMessage[]; tools?: NativeTool[] } | undefined>;
	/** Deadline for a single model request. Defaults to 5 minutes. */
	requestTimeoutMs?: number;
	/** Deadline for a single tool execution. Defaults to 2 minutes. */
	toolTimeoutMs?: number;
	onEvent: (event: NativeLoopEvent) => void;
}
