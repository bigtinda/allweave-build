import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { NativeModelRuntime } from "@allweave/kernel-adapters";
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	Context,
	Model,
	SimpleStreamOptions,
} from "@allweave/model";
import type { SessionDetail } from "../../shared/src/protocol.ts";
import { NativeAgentRuntime } from "../src/sessions/native-runtime.ts";
import type { AgentRuntimeInput } from "../src/sessions/runtime.adapter.ts";

const model = {
	id: "test-model",
	name: "Test Model",
	provider: "test",
	api: "openai-completions",
	baseUrl: "http://localhost",
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	reasoning: false,
	contextWindow: 4096,
	maxTokens: 512,
} as unknown as Model<Api>;

function assistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-completions",
		provider: "test",
		model: "test-model",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	} as AssistantMessage;
}

function fakeRuntime(text: string): NativeModelRuntime {
	return {
		getModel: () => model,
		getModels: () => [model],
		streamSimple: ((_model: Model<Api>, _context: Context, _options?: SimpleStreamOptions) => {
			const message = assistant(text);
			return {
				async *[Symbol.asyncIterator]() {
					yield { type: "text_delta", delta: text } as const;
					yield { type: "done", reason: "stop", message } as const;
				},
				result: async () => message,
			} as unknown as AssistantMessageEventStream;
		}) as NativeModelRuntime["streamSimple"],
	};
}

function fakeToolRuntime(): NativeModelRuntime {
	let calls = 0;
	return {
		getModel: () => model,
		getModels: () => [model],
		streamSimple: ((_model: Model<Api>, _context: Context, _options?: SimpleStreamOptions) => {
			const toolUse = calls++ === 0;
			const message = toolUse
				? ({
						...assistant(""),
						content: [
							{ type: "toolCall", id: "call-1", name: "write", arguments: { path: "x.txt", content: "x" } },
						],
						stopReason: "toolUse",
					} as AssistantMessage)
				: assistant("done");
			return {
				async *[Symbol.asyncIterator]() {
					yield { type: "done", reason: toolUse ? "toolUse" : "stop", message } as const;
				},
				result: async () => message,
			} as unknown as AssistantMessageEventStream;
		}) as NativeModelRuntime["streamSimple"],
	};
}

function toolCallMessage(input: { id: string; name: string; arguments: Record<string, unknown> }): AssistantMessage {
	return {
		...assistant(""),
		content: [{ type: "toolCall", id: input.id, name: input.name, arguments: input.arguments }],
		stopReason: "toolUse",
	} as AssistantMessage;
}

/** Serve the scripted responses in call order. */
function scriptedRuntime(responses: AssistantMessage[]): NativeModelRuntime {
	let index = 0;
	return {
		getModel: () => model,
		getModels: () => [model],
		streamSimple: ((_model: Model<Api>, _context: Context, _options?: SimpleStreamOptions) => {
			const message = responses[Math.min(index, responses.length - 1)] ?? assistant("");
			index += 1;
			const text = message.content
				.filter((block) => block.type === "text")
				.map((block) => block.text)
				.join("");
			return {
				async *[Symbol.asyncIterator]() {
					if (text) yield { type: "text_delta", delta: text } as const;
					yield { type: "done", reason: message.stopReason, message } as const;
				},
				result: async () => message,
			} as unknown as AssistantMessageEventStream;
		}) as NativeModelRuntime["streamSimple"],
	};
}

function detail(messageCount = 0): SessionDetail {
	return {
		id: "session",
		workspaceId: "workspace",
		title: "Test",
		status: "idle",
		updatedAt: new Date().toISOString(),
		model: { id: model.id, provider: model.provider, name: model.name, reasoning: false, available: true },
		thinkingLevel: "medium",
		accessMode: "ask",
		messages: Array.from({ length: messageCount }, (_, index) => ({
			id: `old-${index}`,
			role: "user" as const,
			text: "old",
			thinking: "",
			complete: true,
			timestamp: new Date().toISOString(),
		})),
		tools: [],
		approvals: [],
		activity: [],
		sequence: 0,
	};
}

test("native runtime streams assistant output and usage", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-"));
	try {
		let state = detail();
		const events: string[] = [];
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => state,
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "ask",
				requestApproval: async () => ({ approved: true }),
				refreshAfterPluginChange: async () => {},
			},
			fakeRuntime("hello"),
			join(directory, ".pi"),
		);
		runtime.subscribe((event) => events.push(`${event.phase}:${event.adapted.type}`));
		await runtime.prompt("hi");
		assert.deepEqual(events, [
			"update:message.completed",
			"started:session.started",
			"update:message.delta",
			"update:message.completed",
			"update:session.updated",
			"ended:agent.status",
		]);
		assert.equal(runtime.usage().input, 1);
		state = detail(1);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("partial hunk approval applies only the selected lines", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-hunks-"));
	try {
		await writeFile(join(directory, "x.txt"), "a\nb\nc\nd\n", "utf8");
		let calls = 0;
		let seen: unknown;
		const twoHunks: NativeModelRuntime = {
			getModel: () => model,
			getModels: () => [model],
			streamSimple: ((_model: Model<Api>, _context: Context, _options?: SimpleStreamOptions) => {
				const toolUse = calls++ === 0;
				const message = toolUse
					? ({
							...assistant(""),
							content: [
								{
									type: "toolCall",
									id: "call-1",
									name: "write",
									arguments: { path: "x.txt", content: "a\nB\nc\nD\n" },
								},
							],
							stopReason: "toolUse",
						} as AssistantMessage)
					: assistant("done");
				return {
					async *[Symbol.asyncIterator]() {
						yield { type: "done", reason: toolUse ? "toolUse" : "stop", message } as const;
					},
					result: async () => message,
				} as unknown as AssistantMessageEventStream;
			}) as NativeModelRuntime["streamSimple"],
		};
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "ask",
				requestApproval: async (_id, _name, _input, hunks) => {
					seen = hunks;
					return { approved: true, hunks: [1] };
				},
				refreshAfterPluginChange: async () => {},
			},
			twoHunks,
			join(directory, ".pi"),
		);
		await runtime.prompt("write");
		assert.ok(Array.isArray(seen) && seen.length === 2, "the approval carries both hunks");
		assert.equal(await readFile(join(directory, "x.txt"), "utf8"), "a\nb\nc\nD\n", "only the second hunk is applied");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("native runtime denies write tools in plan mode", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-"));
	try {
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "plan",
				requestApproval: async () => ({ approved: true }),
				refreshAfterPluginChange: async () => {},
			},
			fakeToolRuntime(),
			join(directory, ".pi"),
		);
		const tools: string[] = [];
		runtime.subscribe((event) => {
			if (event.adapted.tool) tools.push(`${event.adapted.tool.status}:${event.adapted.tool.output}`);
		});
		await runtime.prompt("write x.txt");
		assert.equal(tools.at(-1), "failed:计划模式仅允许只读工具。切换权限模式后再执行此操作。");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("native runtime replays tool results on the next prompt", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-"));
	try {
		const contexts: Context[] = [];
		let calls = 0;
		const gateway: NativeModelRuntime = {
			getModel: () => model,
			getModels: () => [model],
			streamSimple: ((_model: Model<Api>, context: Context, _options?: SimpleStreamOptions) => {
				contexts.push(context);
				const toolUse = calls++ === 0;
				const message = toolUse
					? ({
							...assistant(""),
							content: [{ type: "toolCall", id: "call-ls", name: "ls", arguments: { path: "." } }],
							stopReason: "toolUse",
						} as AssistantMessage)
					: assistant(calls === 2 ? "done" : "second");
				return {
					async *[Symbol.asyncIterator]() {
						yield { type: "done", reason: toolUse ? "toolUse" : "stop", message } as const;
					},
					result: async () => message,
				} as unknown as AssistantMessageEventStream;
			}) as NativeModelRuntime["streamSimple"],
		};
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "ask",
				requestApproval: async () => ({ approved: true }),
				refreshAfterPluginChange: async () => {},
			},
			gateway,
			join(directory, ".pi"),
		);
		await runtime.prompt("first");
		await runtime.prompt("second");
		const secondPrompt = contexts.at(-1);
		assert.ok(secondPrompt, "second prompt context missing");
		const serialized = JSON.stringify(secondPrompt.messages);
		assert.match(serialized, /toolResult/u);
		assert.match(serialized, /call-ls/u);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("native runtime abort stops a streaming run", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-"));
	try {
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "ask",
				requestApproval: async () => ({ approved: true }),
				refreshAfterPluginChange: async () => {},
			},
			{
				...fakeRuntime("never"),
				streamSimple: ((_model: Model<Api>, _context: Context, options?: SimpleStreamOptions) => {
					return {
						async *[Symbol.asyncIterator]() {
							yield { type: "text_delta", delta: "partial" } as const;
							await new Promise((_resolve, reject) => {
								options?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
							});
						},
						result: async () => assistant("partial"),
					} as unknown as AssistantMessageEventStream;
				}) as NativeModelRuntime["streamSimple"],
			},
			join(directory, ".pi"),
		);
		const run = runtime.prompt("hi");
		setTimeout(() => runtime.abort(), 10);
		await assert.rejects(run, /aborted/u);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("20 turns stay usable and manual compaction shrinks later prompts", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-"));
	try {
		const contexts: Context[] = [];
		const gateway = fakeRuntime("ok");
		const original = gateway.streamSimple;
		gateway.streamSimple = ((modelArg: Model<Api>, context: Context, options?: SimpleStreamOptions) => {
			contexts.push(context);
			return original(modelArg, context, options);
		}) as NativeModelRuntime["streamSimple"];
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "ask",
				requestApproval: async () => ({ approved: true }),
				refreshAfterPluginChange: async () => {},
				sessionStateFile: join(directory, "session-state", "session.compaction.json"),
			},
			gateway,
			join(directory, ".pi"),
		);
		for (let turn = 0; turn < 20; turn++) {
			await runtime.prompt(`turn ${turn}\n${"context ".repeat(120)}`);
		}
		assert.ok(contexts.length > 20, "over-budget turns trigger in-loop auto-compaction (extra summarizer calls)");
		assert.ok(
			contexts.some((context) => JSON.stringify(context.messages).includes("Context summary")),
			"the auto-compaction summary reaches later model requests",
		);
		const before = contexts.at(-1)?.messages.length ?? 0;
		const result = await runtime.compact({ keepRecentTokens: 100 });
		assert.equal(result.compacted, true);
		assert.ok(result.dropped > 0);
		await runtime.prompt("after compaction");
		const last = contexts.at(-1);
		assert.ok(last, "post-compaction context missing");
		assert.match(JSON.stringify(last.messages), /Context summary/u);
		assert.ok(last.messages.length < before);

		// The compaction base is persisted, so a restarted runtime keeps using it.
		const restarted = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "ask",
				requestApproval: async () => ({ approved: true }),
				refreshAfterPluginChange: async () => {},
				sessionStateFile: join(directory, "session-state", "session.compaction.json"),
			},
			gateway,
			join(directory, ".pi"),
		);
		await restarted.prompt("after restart");
		assert.match(
			JSON.stringify(contexts.at(-1)?.messages),
			/Context summary/u,
			"a restart keeps the persisted compaction base",
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("auto mode lets the same model approve a state change without asking the user", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-review-"));
	try {
		let approvals = 0;
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "auto",
				requestApproval: async () => {
					approvals += 1;
					return { approved: true };
				},
				refreshAfterPluginChange: async () => {},
			},
			scriptedRuntime([
				toolCallMessage({ id: "call-1", name: "write", arguments: { path: "x.txt", content: "x" } }),
				assistant('{"allow": true, "reason": "工作区内的常规写入"}'),
				assistant("done"),
			]),
			join(directory, ".pi"),
		);
		await runtime.prompt("write x.txt");
		assert.equal(approvals, 0, "the reviewer approved the write instead of the user");
		assert.equal(await readFile(join(directory, "x.txt"), "utf8"), "x");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("auto mode sends a rejected call to the user with the review reason", async () => {
	const directory = await mkdtemp(join(tmpdir(), "native-runtime-review-"));
	try {
		let approvals = 0;
		let reason: string | undefined;
		const runtime = new NativeAgentRuntime(
			{
				sessionId: "session",
				workspace: { id: "workspace", name: "w", path: directory },
				pluginDevelopment: false,
				cwd: directory,
				tools: {} as AgentRuntimeInput["tools"],
				state: () => detail(),
				browser: {} as AgentRuntimeInput["browser"],
				pluginWorkspaceId: "workspace",
				accessMode: () => "auto",
				requestApproval: async (_id, _name, _input, _hunks, reviewReason) => {
					approvals += 1;
					reason = reviewReason;
					return { approved: true };
				},
				refreshAfterPluginChange: async () => {},
			},
			scriptedRuntime([
				toolCallMessage({ id: "call-1", name: "write", arguments: { path: "x.txt", content: "x" } }),
				assistant('{"allow": false, "reason": "写入项目外的敏感路径"}'),
				assistant("done"),
			]),
			join(directory, ".pi"),
		);
		await runtime.prompt("write x.txt");
		assert.equal(approvals, 1, "a rejected review falls back to the user");
		assert.equal(reason, "写入项目外的敏感路径");
		assert.equal(await readFile(join(directory, "x.txt"), "utf8"), "x");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
