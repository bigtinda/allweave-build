import type {
	ChatMessage,
	ContextUsage,
	EventType,
	QueuedMessage,
	SessionFailure,
	ToolCall,
} from "../../shared/src/protocol.ts";

/**
 * A workbench event before it is persisted: the transport-agnostic shape the
 * agent service turns into a `SessionEvent`.
 */
export interface AdaptedEvent {
	type: EventType;
	message?: ChatMessage;
	tool?: ToolCall;
	error?: string;
	failure?: SessionFailure;
	conversation?: { messages: ChatMessage[]; tools: ToolCall[] };
	compaction?: { dropped: number; estimatedTokens: number };
	queue?: QueuedMessage[];
	context?: ContextUsage;
	tokenScale?: number;
}
