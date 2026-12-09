import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { estimateText } from "../src/context/budget.ts";
import { buildContext } from "../src/context/builder.ts";
import { compactMessages } from "../src/context/compaction.ts";
import { discoverResources, parseResourceMetadata } from "../src/context/resources.ts";
import type { NativeMessage, NativeTool } from "../src/engine/types.ts";
import { LocalWorkspace } from "../src/workspace/local.ts";

const read: NativeTool = {
	name: "read",
	description: "",
	parameters: {},
	readOnly: true,
	async execute() {
		return { content: "" };
	},
};

test("estimates CJK and latin text without dependencies", () => {
	assert.ok(estimateText("中文内容") > estimateText("hello"));
	assert.equal(estimateText(""), 0);
});

test("builds a stable prefix from AGENTS.md", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-context-"));
	writeFileSync(join(directory, "AGENTS.md"), "use tabs");
	try {
		const workspace = new LocalWorkspace(directory);
		const first = await buildContext({ cwd: directory, workspace, messages: [], tools: [read] });
		const second = await buildContext({ cwd: directory, workspace, messages: [], tools: [read] });
		assert.equal(first.system, second.system);
		assert.match(first.system, /use tabs/u);
		assert.match(first.system, /可用工具: read/u);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("compacts old turns and keeps recent messages", async () => {
	const messages: NativeMessage[] = Array.from({ length: 6 }, (_, index) => ({
		role: "user" as const,
		text: `message ${index} ${"x".repeat(400)}`,
		timestamp: index,
	}));
	const result = await compactMessages(messages, { keepRecentTokens: 200, summarize: async () => "short summary" });
	assert.equal(result.compacted, true);
	assert.match(result.messages[0]?.text ?? "", /short summary/u);
	assert.ok(result.messages.length < messages.length + 1);
});

test("budget compacts before the model request", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-context-"));
	try {
		const workspace = new LocalWorkspace(directory);
		const messages: NativeMessage[] = Array.from({ length: 10 }, (_, index) => ({
			role: "user" as const,
			text: `message ${index} ${"x".repeat(500)}`,
			timestamp: index,
		}));
		let summarized = false;
		const result = await buildContext({
			cwd: directory,
			workspace,
			messages,
			tools: [read],
			maxTokens: 2000,
			keepRecentTokens: 300,
			summarize: async () => {
				summarized = true;
				return "summary";
			},
		});
		assert.equal(result.compacted, 1);
		assert.equal(summarized, true);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("estimate scale applies to the whole context", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-context-"));
	try {
		const workspace = new LocalWorkspace(directory);
		const messages: NativeMessage[] = [{ role: "user", text: "x".repeat(400), timestamp: 0 }];
		const cold = await buildContext({ cwd: directory, workspace, messages, tools: [read] });
		const calibrated = await buildContext({
			cwd: directory,
			workspace,
			messages,
			tools: [read],
			estimateScale: 1.5,
		});
		assert.ok(calibrated.estimatedTokens > cold.estimatedTokens);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("discovers workspace skills without loading bodies", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-context-"));
	try {
		mkdirSync(join(directory, ".pi", "skills", "review"), { recursive: true });
		writeFileSync(
			join(directory, ".pi", "skills", "review", "SKILL.md"),
			["---", "name: review", "description: Review code", "---", "secret body"].join(String.fromCharCode(10)),
		);
		const resources = await discoverResources(directory);
		assert.equal(resources.length, 1);
		assert.equal(resources[0]?.name, "review");
		assert.equal(resources[0]?.description, "Review code");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("skill metadata handles multiline descriptions without interpreting nested fields or body instructions", () => {
	assert.deepEqual(
		parseResourceMetadata(
			"---\nname: example\ndescription: >-\n  Review code and\n  report findings.\nmetadata:\n  name: nested\n---\nname: body",
		),
		{
			name: "example",
			description: "Review code and report findings.",
			metadata: "",
		},
	);
	assert.equal(
		parseResourceMetadata("---\ndescription: |\n  First line\n  Second line\n---").description,
		"First line\nSecond line",
	);
	assert.equal(parseResourceMetadata("---\nname: 'author''s skill'\n---").name, "author's skill");
	assert.equal(parseResourceMetadata('---\ndescription: "Use \\"quotes\\""\n---').description, 'Use "quotes"');
});
