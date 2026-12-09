import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compactMessages } from "../src/context/compaction.ts";
import { runNativeLoop } from "../src/engine/loop.ts";
import { createBuiltinTools } from "../src/engine/tools.ts";
import type { NativeMessage, NativeModelEvent, NativeModelGateway, NativeModelRequest } from "../src/engine/types.ts";
import { NativeLoopLimitError, NativeModelError } from "../src/engine/types.ts";
import { ExtensionRegistry } from "../src/extensions/registry.ts";
import { LocalWorkspace } from "../src/workspace/local.ts";

function gateway(responses: NativeModelEvent[][]): NativeModelGateway & { requests: NativeModelRequest[] } {
	const requests: NativeModelRequest[] = [];
	return {
		requests,
		async *stream(request) {
			requests.push(request);
			const next = responses.shift();
			assert.ok(next, "unexpected model request");
			for (const event of next) yield event;
		},
	};
}

test("streams text and completes a simple turn", async () => {
	const events: string[] = [];
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			gateway: gateway([
				[
					{ type: "text", delta: "Hel" },
					{ type: "text", delta: "lo" },
					{
						type: "done",
						result: { text: "Hello", thinking: "", toolCalls: [], stopReason: "stop" },
					},
				],
			]),
			tools: createBuiltinTools(),
			signal: new AbortController().signal,
			onEvent: (event) => events.push(event.type),
		},
		[],
		"hi",
	);
	assert.equal(result.at(-1)?.text, "Hello");
	assert.deepEqual(events, ["message.delta", "message.delta", "message.completed"]);
});

test("executes a tool then asks the model again", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-loop-"));
	writeFileSync(join(directory, "a.txt"), "content");
	try {
		const requests: NativeModelRequest[] = [];
		const result = await runNativeLoop(
			{
				sessionId: "s",
				cwd: directory,
				system: "test",
				gateway: gateway([
					[
						{
							type: "done",
							result: {
								text: "",
								thinking: "",
								stopReason: "toolUse",
								toolCalls: [{ id: "call-1", name: "read", input: { path: "a.txt" } }],
							},
						},
					],
					[
						{
							type: "done",
							result: { text: "done", thinking: "", toolCalls: [], stopReason: "stop" },
						},
					],
				]),
				tools: createBuiltinTools(),
				signal: new AbortController().signal,
				onEvent: (event) => {
					if (event.type === "tool.started") requests.push({} as NativeModelRequest);
				},
			},
			[],
			"read it",
		);
		assert.equal(requests.length, 1);
		assert.equal(result.at(-1)?.text, "done");
		assert.equal(result.find((message) => message.role === "tool")?.text, "content");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("denied tool returns an error result without executing", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-loop-"));
	try {
		const result = await runNativeLoop(
			{
				sessionId: "s",
				cwd: directory,
				system: "test",
				gateway: gateway([
					[
						{
							type: "done",
							result: {
								text: "",
								thinking: "",
								stopReason: "toolUse",
								toolCalls: [{ id: "call-1", name: "write", input: { path: "x.txt", content: "x" } }],
							},
						},
					],
					[{ type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } }],
				]),
				tools: createBuiltinTools(),
				approve: async () => false,
				signal: new AbortController().signal,
				onEvent: () => {},
			},
			[],
			"write",
		);
		const tool = result.find((message) => message.role === "tool");
		assert.equal(tool?.isError, true);
		assert.match(tool?.text ?? "", /denied/u);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("rejects paths outside the workspace", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-loop-"));
	try {
		const result = await runNativeLoop(
			{
				sessionId: "s",
				cwd: directory,
				system: "test",
				gateway: gateway([
					[
						{
							type: "done",
							result: {
								text: "",
								thinking: "",
								stopReason: "toolUse",
								toolCalls: [{ id: "call-1", name: "read", input: { path: "../outside.txt" } }],
							},
						},
					],
					[{ type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } }],
				]),
				tools: createBuiltinTools(),
				signal: new AbortController().signal,
				onEvent: () => {},
			},
			[],
			"read",
		);
		const tool = result.find((message) => message.role === "tool");
		assert.equal(tool?.isError, true);
		assert.match(tool?.text ?? "", /outside the authorized workspace/u);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("runs read-only tool calls in parallel", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-loop-"));
	const tool = {
		name: "slow_read",
		description: "slow",
		parameters: { type: "object" },
		readOnly: true,
		async execute() {
			await new Promise((resolve) => setTimeout(resolve, 60));
			return { content: "ok" };
		},
	};
	try {
		const started = performance.now();
		await runNativeLoop(
			{
				sessionId: "s",
				cwd: directory,
				system: "test",
				gateway: gateway([
					[
						{
							type: "done",
							result: {
								text: "",
								thinking: "",
								stopReason: "toolUse",
								toolCalls: [
									{ id: "call-1", name: "slow_read", input: {} },
									{ id: "call-2", name: "slow_read", input: {} },
								],
							},
						},
					],
					[{ type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } }],
				]),
				tools: [tool],
				signal: new AbortController().signal,
				onEvent: () => {},
			},
			[],
			"run",
		);
		assert.ok(performance.now() - started < 110, "read-only tools should overlap");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("retries a retryable model error before emitting text", async () => {
	let attempts = 0;
	const model: NativeModelGateway = {
		async *stream() {
			attempts++;
			if (attempts === 1) throw new Error("rate limit exceeded");
			yield { type: "text", delta: "ok" };
			yield { type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } };
		},
	};
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			gateway: model,
			tools: createBuiltinTools(),
			signal: new AbortController().signal,
			onEvent: () => {},
			retryBaseMs: 5,
		},
		[],
		"hi",
	);
	assert.equal(attempts, 2);
	assert.equal(result.at(-1)?.text, "ok");
});

test("spills oversized tool output and keeps a readable path", async () => {
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			signal: new AbortController().signal,
			onEvent: () => undefined,
			gateway: gateway([
				[
					{
						type: "done",
						result: {
							text: "",
							thinking: "",
							toolCalls: [{ id: "big", name: "big", input: {} }],
							stopReason: "toolUse",
						},
					},
				],
				[{ type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } }],
			]),
			tools: [
				{
					name: "big",
					description: "returns a large output",
					parameters: {},
					readOnly: true,
					execute: async () => ({ content: "x".repeat(130_000) }),
				},
			],
		},
		[],
		"go",
	);
	const text = result.at(-2)?.text ?? "";
	assert.match(text, /\[output truncated; full output: (.+)\]/u);
	const path = text.match(/full output: (.+)\]/u)?.[1];
	assert.ok(path && existsSync(path));
	rmSync(path, { force: true });
});

test("injects steering at the next turn boundary", async () => {
	const requests: NativeModelRequest[] = [];
	const model = gateway([
		[
			{
				type: "done",
				result: {
					text: "",
					thinking: "",
					toolCalls: [{ id: "ping", name: "ping", input: {} }],
					stopReason: "toolUse",
				},
			},
		],
		[{ type: "done", result: { text: "done", thinking: "", toolCalls: [], stopReason: "stop" } }],
	]);
	const original = model.stream.bind(model);
	model.stream = (request) => {
		requests.push(request);
		return original(request);
	};
	await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			signal: new AbortController().signal,
			onEvent: () => undefined,
			takeSteering: () => ["focus on tests"],
			gateway: model,
			tools: [
				{
					name: "ping",
					description: "ping",
					parameters: {},
					readOnly: true,
					execute: async () => ({ content: "pong" }),
				},
			],
		},
		[],
		"go",
	);
	assert.ok(requests[1]?.messages.some((message) => message.text === "focus on tests"));
});

test("refreshes extension tools at each turn", async () => {
	const registry = new ExtensionRegistry();
	registry.register({
		name: "late-tools",
		hooks: {
			turn_start: () => {
				registry.registerTool("late-tools", {
					name: "late",
					description: "registered during the turn",
					parameters: { type: "object" },
					readOnly: true,
					async execute() {
						return { content: "late-result" };
					},
				});
			},
		},
	});
	const model = gateway([
		[
			{
				type: "done",
				result: {
					text: "",
					thinking: "",
					stopReason: "toolUse",
					toolCalls: [{ id: "call-late", name: "late", input: {} }],
				},
			},
		],
		[{ type: "done", result: { text: "done", thinking: "", toolCalls: [], stopReason: "stop" } }],
	]);
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			gateway: model,
			tools: createBuiltinTools(),
			extensions: registry,
			signal: new AbortController().signal,
			onEvent: () => {},
		},
		[],
		"use the late tool",
	);
	assert.ok(model.requests[0]?.tools.some((tool) => tool.name === "late"));
	assert.equal(result.at(-2)?.role, "tool");
	assert.equal(result.at(-2)?.text, "late-result");
});

test("throws a structured turn-limit error and continues without repeating tool calls", async () => {
	let calls = 0;
	const executed: string[] = [];
	const model: NativeModelGateway = {
		async *stream() {
			calls += 1;
			if (calls <= 2) {
				yield {
					type: "done",
					result: {
						text: "",
						thinking: "",
						stopReason: "toolUse",
						toolCalls: [{ id: `call-${calls}`, name: "tick", input: {} }],
					},
				};
			} else {
				yield { type: "done", result: { text: "finished", thinking: "", stopReason: "stop", toolCalls: [] } };
			}
		},
	};
	const tool = {
		name: "tick",
		description: "tick",
		parameters: {},
		readOnly: true,
		execute: async () => {
			executed.push("tick");
			return { content: "ok" };
		},
	};
	const options = {
		sessionId: "s",
		cwd: process.cwd(),
		system: "test",
		gateway: model,
		tools: [tool],
		signal: new AbortController().signal,
		onEvent: () => {},
	};
	let history: NativeMessage[] = [];
	try {
		await runNativeLoop({ ...options, maxTurns: 2 }, [], "go");
		assert.fail("expected a turn-limit error");
	} catch (error) {
		assert.ok(error instanceof NativeLoopLimitError);
		assert.equal(error.kind, "turn_limit");
		assert.equal(error.turns, 2);
		assert.equal(error.canContinue, true);
		assert.ok(error.history.length > 0);
		history = error.history;
	}
	const continued = await runNativeLoop(options, history, "go");
	assert.equal(continued.at(-1)?.text, "finished");
	assert.equal(executed.length, 2);
});

test("beforeRequest can compact history without splitting tool pairs", async () => {
	const history: NativeMessage[] = [];
	for (let i = 0; i < 4; i++) {
		history.push({ role: "user", text: `q${i} ${"x".repeat(200)}`, timestamp: Date.now() });
		const id = `c${i}`;
		history.push({
			role: "assistant",
			text: `a${i}`,
			toolCalls: [{ id, name: "tick", input: {} }],
			timestamp: Date.now(),
		});
		history.push({ role: "tool", text: `r${i}`, toolCallId: id, toolName: "tick", timestamp: Date.now() });
	}
	let hookCalls = 0;
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			gateway: gateway([
				[{ type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } }],
			]),
			tools: createBuiltinTools(),
			signal: new AbortController().signal,
			onEvent: () => {},
			beforeRequest: async ({ messages, keepFrom }) => {
				hookCalls += 1;
				const compacted = await compactMessages(messages, { keepRecentTokens: 60, keepFrom });
				return compacted.compacted ? { messages: compacted.messages } : undefined;
			},
		},
		history,
		"go",
	);
	assert.ok(hookCalls >= 1);
	assert.ok(result.some((message) => message.role === "user" && message.text.startsWith("[Context summary]")));
	assert.ok(result.some((message) => message.role === "user" && message.text === "go"));
	const calls = new Set(result.flatMap((message) => message.toolCalls?.map((call) => call.id) ?? []));
	for (const message of result) {
		if (message.role === "tool")
			assert.ok(calls.has(message.toolCallId ?? ""), "tool result keeps its assistant call");
	}
});

test("a hanging tool times out into a structured error result", async () => {
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			gateway: gateway([
				[
					{
						type: "done",
						result: {
							text: "",
							thinking: "",
							stopReason: "toolUse",
							toolCalls: [{ id: "h1", name: "hang", input: {} }],
						},
					},
				],
				[{ type: "done", result: { text: "recovered", thinking: "", stopReason: "stop", toolCalls: [] } }],
			]),
			tools: [
				{
					name: "hang",
					description: "hang",
					parameters: {},
					readOnly: true,
					execute: async () => {
						await new Promise<never>(() => {});
						return { content: "too late" };
					},
				},
			],
			toolTimeoutMs: 50,
			signal: new AbortController().signal,
			onEvent: () => {},
		},
		[],
		"go",
	);
	const toolMessage = result.find((message) => message.role === "tool");
	assert.equal(toolMessage?.isError, true);
	assert.match(toolMessage?.text ?? "", /timed out/);
	assert.equal(result.at(-1)?.text, "recovered");
});

test("a hanging model request hits the request deadline", async () => {
	const model: NativeModelGateway = {
		async *stream(): AsyncGenerator<NativeModelEvent> {
			await new Promise<never>(() => {});
			yield { type: "done", result: { text: "late", thinking: "", toolCalls: [], stopReason: "stop" } };
		},
	};
	try {
		await runNativeLoop(
			{
				sessionId: "s",
				cwd: process.cwd(),
				system: "test",
				gateway: model,
				tools: createBuiltinTools(),
				requestTimeoutMs: 50,
				maxRetries: 0,
				retryBaseMs: 5,
				signal: new AbortController().signal,
				onEvent: () => {},
			},
			[],
			"go",
		);
		assert.fail("expected a deadline error");
	} catch (error) {
		assert.ok(error instanceof NativeModelError);
		assert.equal(error.kind, "network");
		assert.equal(error.retryable, true);
		assert.match(error.message, /timed out/);
	}
});

test("reads large files in offset/limit chunks", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-tools-"));
	try {
		const big = "0123456789".repeat(200_000);
		writeFileSync(join(directory, "big.txt"), big);
		const read = createBuiltinTools().find((tool) => tool.name === "read");
		assert.ok(read);
		const context = {
			sessionId: "s",
			cwd: directory,
			workspace: new LocalWorkspace(directory),
			signal: new AbortController().signal,
		};
		await assert.rejects(read.execute({ path: "big.txt" }, context), /larger than 1 MB/);
		const head = await read.execute({ path: "big.txt", offset: 0, limit: 5 }, context);
		assert.equal(head.content, "01234");
		const mid = await read.execute({ path: "big.txt", offset: 199_999, limit: 5 }, context);
		assert.equal(mid.content, "90123");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("keeps tool image results on the tool message", async () => {
	const result = await runNativeLoop(
		{
			sessionId: "s",
			cwd: process.cwd(),
			system: "test",
			gateway: gateway([
				[
					{
						type: "done",
						result: {
							text: "",
							thinking: "",
							stopReason: "toolUse",
							toolCalls: [{ id: "shot", name: "shot", input: {} }],
						},
					},
				],
				[{ type: "done", result: { text: "ok", thinking: "", toolCalls: [], stopReason: "stop" } }],
			]),
			tools: [
				{
					name: "shot",
					description: "screenshot",
					parameters: {},
					readOnly: true,
					execute: async () => ({
						content: "captured",
						images: [{ name: "shot.jpg", mimeType: "image/jpeg", data: "AJKL" }],
					}),
				},
			],
			signal: new AbortController().signal,
			onEvent: () => {},
		},
		[],
		"take a screenshot",
	);
	const tool = result.find((message) => message.role === "tool");
	assert.equal(tool?.text, "captured");
	assert.deepEqual(tool?.images, [{ name: "shot.jpg", mimeType: "image/jpeg", data: "AJKL" }]);
});

test("grep scans files without loading them whole", async () => {
	const directory = mkdtempSync(join(tmpdir(), "kernel-grep-"));
	try {
		writeFileSync(join(directory, "a.txt"), "hello\nneedle here\nbye\n");
		writeFileSync(join(directory, "b.txt"), "nothing\n");
		const grep = createBuiltinTools().find((tool) => tool.name === "grep");
		assert.ok(grep);
		const context = {
			sessionId: "s",
			cwd: directory,
			workspace: new LocalWorkspace(directory),
			signal: new AbortController().signal,
		};
		const result = await grep.execute({ pattern: "needle", path: "." }, context);
		assert.match(result.content, /a\.txt:2:needle here/u);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
