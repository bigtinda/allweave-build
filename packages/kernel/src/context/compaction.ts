import type { NativeMessage } from "../engine/types.ts";
import { estimateMessages } from "./budget.ts";

export interface CompactionOptions {
	keepRecentTokens: number;
	/** Never drop messages at or after this index; the cut walks back to a user turn. */
	keepFrom?: number;
	/** Multiplier matching the caller's budget estimates; defaults to 1. */
	estimateScale?: number;
	summarize?: (messages: NativeMessage[]) => Promise<string>;
}

export interface CompactionResult {
	messages: NativeMessage[];
	summary?: string;
	dropped: number;
	compacted: boolean;
}

function cutAtUserTurn(messages: NativeMessage[], keepRecentTokens: number, scale = 1): number {
	let tokens = 0;
	let index = messages.length;
	while (index > 0 && tokens < keepRecentTokens) {
		index--;
		tokens += estimateMessages([messages[index] as NativeMessage], scale);
	}
	// Exclude the message that pushed the kept suffix over budget so the suffix
	// fits; when everything fits (index 0 with tokens under budget) keep cut at 0.
	let cut = tokens >= keepRecentTokens ? index + 1 : index;
	while (cut < messages.length && messages[cut]?.role !== "user") cut++;
	return cut >= messages.length ? Math.max(0, messages.length - 1) : cut;
}

/** Drops old turns and replaces them with a summary. Callers own persistence/events. */
export async function compactMessages(
	messages: NativeMessage[],
	options: CompactionOptions,
): Promise<CompactionResult> {
	if (messages.length === 0) return { messages, dropped: 0, compacted: false };
	let cut = cutAtUserTurn(messages, options.keepRecentTokens, options.estimateScale ?? 1);
	if (options.keepFrom !== undefined) {
		cut = Math.min(cut, Math.max(0, options.keepFrom));
		while (cut > 0 && messages[cut]?.role !== "user") cut--;
	}
	if (cut <= 0) return { messages, dropped: 0, compacted: false };
	const dropped = messages.slice(0, cut);
	const recent = messages.slice(cut);
	const summary = options.summarize
		? await options.summarize(dropped)
		: `Earlier conversation was compacted (${dropped.length} messages).`;
	return {
		messages: [{ role: "user", text: `[Context summary]\n${summary}`, timestamp: Date.now() }, ...recent],
		summary,
		dropped: dropped.length,
		compacted: true,
	};
}
