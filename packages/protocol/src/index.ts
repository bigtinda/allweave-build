export type AgentStatus = "idle" | "running" | "approval" | "error" | "interrupted";
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type AccessMode = "plan" | "ask" | "auto" | "full";
export type SessionPurpose = "plugin-development" | "side-thread";
export interface Workspace {
	id: string;
	name: string;
	path: string;
	kind?: "plugin-development";
}
export interface LocalFolder {
	name: string;
	path: string;
}
export interface LocalFolderListing {
	currentPath?: string;
	parentPath?: string;
	roots: LocalFolder[];
	directories: LocalFolder[];
}
export interface GitWorktree {
	path: string;
	branch: string;
}
export interface GitWorkspaceStatus {
	repositoryPath?: string;
	branch?: string;
	branches: string[];
	worktrees: GitWorktree[];
	changedFiles: string[];
}
export interface GitChange {
	path: string;
	index: string;
	working: string;
	conflict: boolean;
	/** Lines added by this change, when the repository can report them. */
	added?: number;
	/** Lines removed by this change, when the repository can report them. */
	deleted?: number;
}
export interface GitChanges {
	branch: string;
	branches: string[];
	head: string;
	indexRevision: string;
	files: GitChange[];
}
export interface GitDiff {
	text: string;
	binary: boolean;
}
export interface ModelOption {
	id: string;
	provider: string;
	name: string;
	reasoning: boolean;
	/** The model accepts image input. */
	image?: boolean;
	/** Prompt token limit reported by the provider catalog. */
	contextWindow?: number;
	available: boolean;
}
export type ProviderAuthPrompt =
	| { type: "text" | "secret" | "manual_code"; message: string; placeholder?: string }
	| {
			type: "select";
			message: string;
			options: Array<{ id: string; label: string; description?: string }>;
	  };
export type ProviderAuthNotification =
	| { type: "info"; message: string; links?: readonly { url: string; label?: string }[] }
	| { type: "auth_url"; url: string; instructions?: string }
	| {
			type: "device_code";
			userCode: string;
			verificationUri: string;
			intervalSeconds?: number;
			expiresInSeconds?: number;
	  }
	| { type: "progress"; message: string };
export interface ProviderOption {
	id: string;
	name: string;
	category: string;
	modelCount: number;
	configured: boolean;
	authSource?: string;
	apiKey?: { name: string; interactive: boolean };
	oauth?: { name: string; label: string; subscription: boolean };
}
export type ProviderLoginType = "api_key" | "oauth";
export type ProviderLoginStatus = "running" | "waiting" | "succeeded" | "failed" | "cancelled";
export interface ProviderLoginView {
	id: string;
	providerId: string;
	type: ProviderLoginType;
	status: ProviderLoginStatus;
	prompt?: ProviderAuthPrompt;
	notifications: ProviderAuthNotification[];
	error?: string;
}
export interface KernelInfo {
	version: string;
	integration: "in-process";
}
export interface StorageCategory {
	id: string;
	label: string;
	path: string;
	bytes: number;
	files: number;
}
export interface StoredSession {
	id: string;
	title: string;
	status: AgentStatus;
	updatedAt: string;
	bytes: number;
}
export interface StorageSummary {
	categories: StorageCategory[];
	totalBytes: number;
	disk?: { totalBytes: number; freeBytes: number };
	sessions: StoredSession[];
}
export interface ChatToolCall {
	id: string;
	name: string;
	input: unknown;
}
export interface ChatToolResult {
	toolCallId: string;
	name: string;
	output?: string;
	isError?: boolean;
	timestamp?: string;
}
export interface ChatImage {
	name: string;
	mimeType: string;
	/** Workspace-relative path. The persisted projection never stores image bytes. */
	path?: string;
	/** Legacy inline payload. New messages must use `path`. */
	data?: string;
}

/** A message accepted while the session was running, waiting for a model turn. */
export interface QueuedMessage {
	id: string;
	text: string;
	attachments?: Array<{ name: string; content: string }>;
	images?: ChatImage[];
	references?: string[];
	createdAt: string;
}

/** Prompt usage of the most recent model request. */
export interface ContextUsage {
	/** Prompt tokens of that request, cached and uncached. */
	used: number;
	/** Context window of the model that served the request. */
	window: number;
	/** Uncached prompt tokens. */
	input?: number;
	cacheRead?: number;
	cacheWrite?: number;
}

export interface ChatMessage {
	id: string;
	role: "user" | "assistant";
	text: string;
	thinking: string;
	complete: boolean;
	timestamp: string;
	error?: string;
	changedFiles?: string[];
	input?: { text: string; references: string[] };
	images?: ChatImage[];
	/** Native-engine tool context, persisted so the next turn can replay it. */
	toolCalls?: ChatToolCall[];
	toolResults?: ChatToolResult[];
}
export interface ToolCall {
	id: string;
	name: string;
	input: unknown;
	output?: unknown;
	status: "approval" | "running" | "completed" | "failed";
	startedAt: string;
	durationMs?: number;
}
/** One reviewable change of a write or edit, shown before the file is modified. */
export interface ApprovalHunk {
	index: number;
	path: string;
	/** Unified diff header, for example "@@ -12,5 +12,7 @@". */
	header: string;
	/** Diff lines, each prefixed with a space, "+" or "-". */
	lines: string[];
}
export interface Approval {
	id: string;
	toolCallId: string;
	name: string;
	input: unknown;
	/** Why an automatic review sent this call to the user, when one ran. */
	reason?: string;
	expiresAt: string;
	/** Present for file writes: the caller may approve only some hunks. */
	hunks?: ApprovalHunk[];
}
export interface Activity {
	id: number;
	type: string;
	timestamp: string;
	description: string;
}
export interface SessionSummary {
	id: string;
	workspaceId: string;
	title: string;
	purpose?: SessionPurpose;
	/** Set for a side thread: the conversation it was started from. */
	parentSessionId?: string;
	archivedAt?: string;
	status: AgentStatus;
	updatedAt: string;
	model?: ModelOption;
	thinkingLevel: ThinkingLevel;
	accessMode: AccessMode;
}
export interface SessionUsageRecord {
	id: string;
	workspaceId: string;
	title: string;
	updatedAt: string;
	model?: ModelOption;
	tokens?: SessionDetail["tokens"];
	lastRunUsage?: RunUsage;
	runs: RunUsage[];
}
export interface RunUsage {
	startedAt: string;
	durationMs: number;
	model?: { provider: string; id: string };
	outcome: "completed" | "aborted" | "error";
	status: "available" | "unavailable";
	tokens?: { input: number; output: number; total: number; cacheRead?: number; cacheWrite?: number; cost?: number };
	compactions?: number;
	toolResultCharacters: number;
	toolResults: Array<{ name: string; characters: number }>;
}
/** Where a run failed. Drives retry/continue semantics, not free text. */
export type SessionFailurePhase =
	| "model_stream"
	| "context_length"
	| "turn_limit"
	| "tool_timeout"
	| "network"
	| "provider";

/** Structured run failure. Persisted on the session so retry survives a page refresh. */
export interface SessionFailure {
	phase: SessionFailurePhase;
	/** A same-turn re-send or a continued run is worth trying. */
	retryable: boolean;
	/** Projection sequence of the last event known to be safe to resume from. */
	lastSafeEventId?: number;
	message: string;
	/** "继续执行" may resume from completed history. */
	canContinue: boolean;
	/** Safe only when the failure hit during the model request with no new tool side effects. */
	sameTurnSafe?: boolean;
	/** A partial assistant message was kept so the user can continue from it. */
	partial?: boolean;
}

export interface SessionDetail extends SessionSummary {
	messages: ChatMessage[];
	tools: ToolCall[];
	approvals: Approval[];
	/** Messages queued while a run was active, in delivery order. */
	queue?: QueuedMessage[];
	/** Prompt usage of the most recent model request. */
	context?: ContextUsage;
	activity: Activity[];
	sequence: number;
	tokens?: { input: number; output: number; total: number; cacheRead?: number; cacheWrite?: number; cost?: number };
	/** Learned token-estimate multiplier for the native context builder. */
	tokenScale?: number;
	error?: string;
	/** Structured run failure; set by agent.error, cleared when a new run starts. */
	failure?: SessionFailure;
	/** A failed projection left the workbench state behind; rebuild it from the transcript. */
	recoveryRequired?: boolean;
	lastRunUsage?: RunUsage;
}
export type UsageSummary = SessionUsageRecord[];
export interface FileEntry {
	name: string;
	path: string;
	directory: boolean;
	size: number;
	modifiedAt: string;
}
export interface FileContent {
	path: string;
	content: string;
	revision: string;
	truncated?: boolean;
}
export interface SkillInfo {
	name: string;
	description: string;
	filePath: string;
	status: "loaded";
}
export interface Resources {
	skills: SkillInfo[];
	extensions: string[];
	diagnostics: string[];
}
export interface ResourceImportFile {
	path: string;
	base64: string;
}
export interface SkillImportResult {
	name: string;
	filesImported: number;
}
export type EventType =
	| "session.started"
	| "session.updated"
	| "session.recovered"
	| "message.delta"
	| "message.completed"
	| "conversation.rewound"
	| "conversation.branched"
	| "tool.started"
	| "tool.updated"
	| "tool.completed"
	| "queue.updated"
	| "context.compacted"
	| "agent.status"
	| "agent.error"
	| "approval.requested"
	| "approval.expired";
export interface SessionEvent {
	type: EventType;
	sessionId: string;
	eventId: number;
	messageId: string | null;
	timestamp: string;
	message?: ChatMessage;
	tool?: ToolCall;
	conversation?: { messages: ChatMessage[]; tools: ToolCall[] };
	compaction?: { dropped: number; estimatedTokens: number };
	// Summary state accompanies every event so reconnects and model/status changes agree.
	summary: SessionSummary;
	approvals: Approval[];
	queue?: QueuedMessage[];
	context?: ContextUsage;
	tokens?: SessionDetail["tokens"];
	tokenScale?: number;
	error?: string;
	failure?: SessionFailure;
	/** Set by a recovery event; omitted events keep the current value. */
	recoveryRequired?: boolean;
	lastRunUsage?: RunUsage;
}
export type SocketMessage = { type: "session.snapshot"; session: SessionDetail } | SessionEvent;

/** Remove inline image bytes before a message is persisted or sent over the wire. */
export function withoutImagePayload(message: ChatMessage): ChatMessage {
	if (!message.images?.some((image) => image.data !== undefined)) return message;
	return {
		...message,
		images: message.images.map((image) => ({
			name: image.name,
			mimeType: image.mimeType,
			...(image.path ? { path: image.path } : {}),
		})),
	};
}

export function applyEvent(session: SessionDetail, event: SessionEvent): SessionDetail {
	if (event.sessionId !== session.id || event.eventId <= session.sequence) return session;
	const messages = event.message
		? session.messages.some((message) => message.id === event.message?.id)
			? session.messages.map((message) => (message.id === event.message?.id ? event.message! : message))
			: [...session.messages, event.message]
		: session.messages;
	const tools = event.tool
		? session.tools.some((tool) => tool.id === event.tool?.id)
			? session.tools.map((tool) => (tool.id === event.tool?.id ? event.tool! : tool))
			: [...session.tools, event.tool]
		: session.tools;
	return {
		...session,
		...event.summary,
		messages: event.conversation?.messages ?? messages,
		tools: event.conversation?.tools ?? tools,
		sequence: event.eventId,
		approvals: event.approvals,
		queue: event.queue ?? session.queue,
		context: event.context ?? session.context,
		tokens: event.tokens,
		tokenScale: event.tokenScale ?? session.tokenScale,
		error: event.error,
		failure: event.type === "session.started" ? undefined : (event.failure ?? session.failure),
		recoveryRequired: event.recoveryRequired ?? session.recoveryRequired,
		lastRunUsage: event.lastRunUsage ?? session.lastRunUsage,
		activity: [
			...session.activity,
			{
				id: event.eventId,
				type: event.type,
				timestamp: event.timestamp,
				description: event.tool?.name ?? event.error ?? event.type,
			},
		].slice(-150),
	};
}
