import { diffArrays } from "diff";
import type { ApprovalHunk } from "../../../shared/src/protocol.ts";

export interface LineHunk {
	index: number;
	/** 0-based start and end (exclusive) in the old text. */
	oldStart: number;
	oldEnd: number;
	/** Replacement lines for the changed region. */
	newLines: string[];
}

const CONTEXT = 3;
const MAX_LINES = 20_000;
const MAX_EDIT_LENGTH = 2_000;
const DIFF_TIMEOUT_MS = 50;

function lines(text: string): string[] {
	if (text === "") return [];
	const parts = text.split(/\r?\n/u);
	// A trailing newline is not an extra empty line; it is preserved on write.
	if (parts.at(-1) === "") parts.pop();
	return parts;
}

/** Changed regions between two texts, one hunk per contiguous change. */
export function lineHunks(oldText: string, newText: string): LineHunk[] {
	const before = lines(oldText);
	const after = lines(newText);
	if (before.length > MAX_LINES || after.length > MAX_LINES) {
		// Too large to diff line by line: treat it as one full replacement.
		return oldText === newText ? [] : [{ index: 0, oldStart: 0, oldEnd: before.length, newLines: after }];
	}
	if (oldText === newText) return [];
	const changes = diffArrays(before, after, { maxEditLength: MAX_EDIT_LENGTH, timeout: DIFF_TIMEOUT_MS });
	// An aborted comparison still needs an explicit, approvable replacement.
	if (!changes) return [{ index: 0, oldStart: 0, oldEnd: before.length, newLines: after }];
	const hunks: LineHunk[] = [];
	let cursor = 0;
	let open: LineHunk | undefined;
	const flush = (): void => {
		if (open) hunks.push(open);
		open = undefined;
	};
	for (const change of changes) {
		if (!change.added && !change.removed) {
			flush();
			cursor += change.count;
			continue;
		}
		open ??= { index: hunks.length, oldStart: cursor, oldEnd: cursor, newLines: [] };
		if (change.removed) {
			cursor += change.count;
			open.oldEnd = cursor;
		} else {
			open.newLines.push(...change.value);
		}
	}
	flush();
	return hunks;
}

/** Rebuild a file applying only the selected hunks; unselected ones stay unchanged. */
export function applySelectedHunks(oldText: string, hunks: LineHunk[], selected: number[]): string {
	const before = lines(oldText);
	const keep = new Set(selected);
	const result: string[] = [];
	let cursor = 0;
	for (const hunk of hunks) {
		result.push(...before.slice(cursor, hunk.oldStart));
		if (keep.has(hunk.index)) result.push(...hunk.newLines);
		else result.push(...before.slice(hunk.oldStart, hunk.oldEnd));
		cursor = hunk.oldEnd;
	}
	result.push(...before.slice(cursor));
	return `${result.join("\n")}${oldText.endsWith("\n") ? "\n" : ""}`;
}

/** Display form for the approval dialog: a few context lines around each change. */
export function approvalHunks(oldText: string, newText: string, path: string): ApprovalHunk[] {
	const before = lines(oldText);
	const hunks = lineHunks(oldText, newText);
	return hunks.slice(0, 20).map((hunk) => {
		const from = Math.max(0, hunk.oldStart - CONTEXT);
		const to = Math.min(before.length, hunk.oldEnd + CONTEXT);
		const body: string[] = [];
		for (let index = from; index < hunk.oldStart; index++) body.push(` ${before[index]}`);
		for (const removed of before.slice(hunk.oldStart, hunk.oldEnd)) body.push(`-${removed}`);
		for (const added of hunk.newLines) body.push(`+${added}`);
		for (let index = hunk.oldEnd; index < to; index++) body.push(` ${before[index]}`);
		const oldCount = hunk.oldEnd - hunk.oldStart;
		const newCount = hunk.newLines.length;
		return {
			index: hunk.index,
			path,
			header: `@@ -${hunk.oldStart + 1},${oldCount} +${hunk.oldStart + 1},${newCount} @@`,
			lines: body.slice(0, 200),
		};
	});
}
