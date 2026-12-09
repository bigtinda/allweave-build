import assert from "node:assert/strict";
import { test } from "node:test";
import { applySelectedHunks, approvalHunks, lineHunks } from "../src/sessions/diffs.ts";

test("finds one hunk per contiguous change", () => {
	const oldText = "a\nb\nc\nd\ne\nf\ng\nh\n";
	const newText = "a\nb\nC\nd\ne\nf\ng\nH\n";
	const hunks = lineHunks(oldText, newText);
	assert.equal(hunks.length, 2);
	assert.deepEqual(
		hunks.map((hunk) => ({ oldStart: hunk.oldStart, oldEnd: hunk.oldEnd, newLines: hunk.newLines })),
		[
			{ oldStart: 2, oldEnd: 3, newLines: ["C"] },
			{ oldStart: 7, oldEnd: 8, newLines: ["H"] },
		],
	);
	assert.deepEqual(lineHunks(oldText, oldText), []);
});

test("mixing insertions and deletions keeps the old ranges correct", () => {
	const oldText = "one\ntwo\nthree\n";
	const newText = "one\ninserted\nthree\n";
	const hunks = lineHunks(oldText, newText);
	assert.deepEqual(hunks, [{ index: 0, oldStart: 1, oldEnd: 2, newLines: ["inserted"] }]);
});

test("applies only the selected hunks", () => {
	const oldText = "a\nb\nc\nd\n";
	const newText = "a\nB\nc\nD\n";
	const hunks = lineHunks(oldText, newText);
	assert.equal(applySelectedHunks(oldText, hunks, [0]), "a\nB\nc\nd\n");
	assert.equal(applySelectedHunks(oldText, hunks, [1]), "a\nb\nc\nD\n");
	assert.equal(applySelectedHunks(oldText, hunks, []), "a\nb\nc\nd\n");
	assert.equal(applySelectedHunks(oldText, hunks, [0, 1]), "a\nB\nc\nD\n");
});

test("applying every hunk reproduces the new text", () => {
	const oldText = "alpha\nbeta\ngamma\ndelta\nepsilon\n";
	const newText = "alpha\nBETA\ngamma\nepsilon\nzeta\n";
	const hunks = lineHunks(oldText, newText);
	assert.equal(
		applySelectedHunks(
			oldText,
			hunks,
			hunks.map((hunk) => hunk.index),
		),
		newText,
	);
});

test("builds display hunks with context and a unified header", () => {
	const oldText = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";
	const newText = "1\n2\n3\n4\nfive\n6\n7\n8\n9\n10\n";
	const [hunk] = approvalHunks(oldText, newText, "notes.txt");
	assert.ok(hunk);
	assert.equal(hunk.path, "notes.txt");
	assert.match(hunk.header, /^@@ -5,1 \+5,1 @@$/u);
	assert.ok(hunk.lines.includes("-5"));
	assert.ok(hunk.lines.includes("+five"));
	assert.ok(hunk.lines.includes(" 2"), "context lines are included");
});

test("a brand new file is one insertion hunk", () => {
	const hunks = lineHunks("", "first\nsecond\n");
	assert.deepEqual(hunks, [{ index: 0, oldStart: 0, oldEnd: 0, newLines: ["first", "second"] }]);
});

test("bounded diff preserves partial approval and reconstructs repeated and empty lines", () => {
	const cases = [
		["a\na\nb\na\n", "a\nb\na\na\n"],
		["a\n\nb\n", "\na\nb\n\n"],
		["a\nb\n", ""],
		["", "a\nb"],
		["a\r\nb\r\n", "a\nB\n"],
	];
	for (const [before, after] of cases) {
		const hunks = lineHunks(before, after);
		const result = applySelectedHunks(
			before,
			hunks,
			hunks.map((hunk) => hunk.index),
		);
		const normalized = after.replaceAll("\r\n", "\n").replace(/\n$/u, "");
		assert.equal(result, normalized + (before.endsWith("\n") ? "\n" : ""));
		for (const hunk of hunks) {
			assert.ok(hunk.oldStart <= hunk.oldEnd);
			assert.ok(hunk.index === 0 || hunks[hunk.index - 1].oldEnd <= hunk.oldStart);
		}
	}
});

test("large sparse edits keep separate approvals and extreme differences fall back explicitly", () => {
	const before = Array.from({ length: 10_000 }, (_, index) => `line ${index}`);
	const after = [...before];
	after[25] = "first change";
	after[9_975] = "last change";
	const oldText = `${before.join("\n")}\n`;
	const newText = `${after.join("\n")}\n`;
	const hunks = lineHunks(oldText, newText);
	assert.equal(hunks.length, 2);
	assert.equal(applySelectedHunks(oldText, hunks, [0, 1]), newText);
	assert.ok(applySelectedHunks(oldText, hunks, [0]).includes("line 9975\n"));
	const replacement = Array.from({ length: 3_000 }, (_, index) => `new ${index}`).join("\n");
	const fallback = lineHunks(before.slice(0, 3_000).join("\n"), replacement);
	assert.equal(fallback.length, 1);
	assert.equal(fallback[0].oldEnd, 3_000);
	assert.equal(applySelectedHunks(before.slice(0, 3_000).join("\n"), fallback, [0]), replacement);
});
