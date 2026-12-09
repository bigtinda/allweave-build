import assert from "node:assert/strict";
import { test } from "node:test";
import { buildContext } from "../src/context/builder.ts";
import { isConversationOnly } from "../src/engine/conversation.ts";
import { runNativeLoop } from "../src/engine/loop.ts";
import type {
	NativeLoopEvent,
	NativeModelEvent,
	NativeModelGateway,
	NativeModelRequest,
	NativeTool,
	NativeWorkspace,
} from "../src/engine/types.ts";
import { NativeModelError } from "../src/engine/types.ts";
import { ExtensionRegistry } from "../src/extensions/registry.ts";

test("only standalone social messages use the conversation path", () => {
	for (const text of ["你好", " 您好！ ", "你好呀～", "Hi!", "Ｈｅｌｌｏ！", "Good morning.", "谢谢你", "再见"])
		assert.equal(isConversationOnly(text), true, text);
	for (const text of [
		"好的",
		"继续",
		"可以",
		"谢谢，继续改",
		"你好，帮我检查代码",
		"hello world",
		"创建一个你好项目",
		"输出你好",
		'"你好"',
		"你好\n检查文件",
		"你会做什么？",
		"",
		"你好".repeat(100),
	])
		assert.equal(isConversationOnly(text), false, text);
	assert.equal(isConversationOnly("你好", true), false);
});

test("conversation context is stable and does not read project instructions or advertise tools and skills", async () => {
	let reads = 0;
	const workspace: NativeWorkspace = {
		root: process.cwd(),
		resolve: async () => {
			reads++;
			throw new Error("unexpected workspace read");
		},
		read: async () => {
			reads++;
			throw new Error("unexpected workspace read");
		},
		write: async () => {
			throw new Error("unexpected write");
		},
	};
	const options = {
		cwd: workspace.root,
		workspace,
		conversationOnly: true,
		messages: [],
		tools: [],
		resources: [{ name: "create-project", description: "create a project" }],
	};
	const first = await buildContext(options);
	const second = await buildContext({ ...options, cwd: "another-workspace" });
	assert.equal(reads, 0);
	assert.equal(first.system, second.system);
	assert.ok(!first.system.includes("create-project"));
	assert.match(first.system, /不创建项目或文件/u);
});

function gateway(responses: NativeModelEvent[][]) {
	const requests: NativeModelRequest[] = [];
	const model: NativeModelGateway = {
		async *stream(request) {
			requests.push(request);
			const response = responses.shift();
			assert.ok(response, "unexpected model request");
			for (const event of response) yield event;
		},
	};
	return { model, requests };
}

test("a tool-free turn streams a normal model response in one request", async () => {
	const fake = gateway([
		[
			{ type: "text", delta: "你好！" },
			{ type: "done", result: { text: "你好！", thinking: "", toolCalls: [], stopReason: "stop" } },
		],
	]);
	const events: NativeLoopEvent[] = [];
	const messages = await runNativeLoop(
		{
			sessionId: "greeting",
			cwd: process.cwd(),
			system: "reply briefly",
			tools: [],
			gateway: fake.model,
			signal: new AbortController().signal,
			onEvent: (event) => events.push(event),
		},
		[],
		"你好",
	);
	assert.equal(fake.requests.length, 1);
	assert.deepEqual(fake.requests[0].tools, []);
	assert.equal(messages.at(-1)?.text, "你好！");
	assert.deepEqual(
		events.map((event) => event.type),
		["message.delta", "message.completed"],
	);
});

test("a model cannot execute a tool in a tool-free request, even if an extension registered it", async () => {
	let executed = 0;
	let approved = 0;
	const tool: NativeTool = {
		name: "create_project",
		description: "create",
		parameters: {},
		readOnly: false,
		execute: async () => {
			executed++;
			return { content: "created" };
		},
	};
	const extension = new ExtensionRegistry();
	extension.register({
		name: "extra",
		hooks: {
			turn_start: () => {
				extension.registerTool("extra", tool);
			},
		},
	});
	const fake = gateway([
		[
			{
				type: "done",
				result: {
					text: "",
					thinking: "",
					toolCalls: [{ id: "unwanted", name: tool.name, input: {} }],
					stopReason: "toolUse",
				},
			},
		],
		[{ type: "done", result: { text: "你好！", thinking: "", toolCalls: [], stopReason: "stop" } }],
	]);
	const events: NativeLoopEvent[] = [];
	const result = await runNativeLoop(
		{
			sessionId: "greeting",
			cwd: process.cwd(),
			system: "reply briefly",
			tools: [],
			extensions: extension,
			beforeRequest: async () => ({ tools: [] }),
			gateway: fake.model,
			signal: new AbortController().signal,
			approve: async () => {
				approved++;
				return true;
			},
			onEvent: (event) => events.push(event),
		},
		[],
		"你好",
	);
	assert.equal(executed, 0);
	assert.equal(approved, 0);
	assert.equal(fake.requests.length, 2);
	assert.ok(fake.requests.every((request) => request.tools.length === 0));
	assert.equal(events.filter((event) => event.type.startsWith("tool.")).length, 0);
	assert.equal(result.at(-1)?.text, "你好！");
});

test("repeated unwanted tool calls stop after one corrective response", async () => {
	const response: NativeModelEvent[] = [
		{
			type: "done",
			result: {
				text: "",
				thinking: "",
				toolCalls: [{ id: "unwanted", name: "write", input: {} }],
				stopReason: "toolUse",
			},
		},
	];
	const fake = gateway([response, response]);
	await assert.rejects(
		runNativeLoop(
			{
				sessionId: "greeting",
				cwd: process.cwd(),
				system: "reply briefly",
				tools: [],
				gateway: fake.model,
				signal: new AbortController().signal,
				onEvent: () => {},
			},
			[],
			"你好",
		),
		(error) => error instanceof NativeModelError && !error.retryable,
	);
	assert.equal(fake.requests.length, 2);
});
