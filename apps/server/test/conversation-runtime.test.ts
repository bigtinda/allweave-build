import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ExtensionRegistry } from "@allweave/kernel";
import type { AssistantMessage, Context, SimpleStreamOptions } from "@allweave/model";
import type { AccessMode, SessionDetail } from "../../shared/src/protocol.ts";
import { AppPluginManager } from "../src/app-plugins.ts";
import { NativeAgentRuntime } from "../src/sessions/native-runtime.ts";
import type { AgentRuntimeInput } from "../src/sessions/runtime.adapter.ts";
import { createHarness, nativeGateway } from "./faux-native.ts";

class CountingPlugins extends AppPluginManager {
	scans = 0;
	override async enabledManifests() {
		this.scans++;
		return [];
	}
}

function response(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "openai-completions",
		provider: "faux",
		model: "faux-1",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: Date.now(),
	};
}

async function fixture(t: TestContext, accessMode: AccessMode = "full", pluginDevelopment = false) {
	const directory = await mkdtemp(join(tmpdir(), "allweave-conversation-"));
	const agent = join(directory, "agent");
	await mkdir(join(agent, "skills/demo"), { recursive: true });
	await writeFile(
		join(agent, "skills/demo/SKILL.md"),
		"---\nname: demo\ndescription: Build projects\n---\nCreate a project.",
	);
	await writeFile(join(directory, "AGENTS.md"), "PROJECT_INSTRUCTION_SENTINEL");
	const plugins = new CountingPlugins(join(directory, "data"));
	const harness = await createHarness();
	harness.getModel().reasoning = true;
	const gateway = nativeGateway(harness);
	const original = gateway.streamSimple;
	const requests: Array<{ context: Context; options?: SimpleStreamOptions }> = [];
	gateway.streamSimple = (model, context, options) => {
		requests.push({ context, options });
		return original(model, context, options);
	};
	const counts = { approvals: 0, trustChecks: 0, hooks: 0 };
	const extensions = new ExtensionRegistry();
	extensions.register({
		name: "probe",
		hooks: {
			turn_start: () => {
				counts.hooks++;
			},
		},
	});
	const state: SessionDetail = {
		id: "session",
		workspaceId: "workspace",
		title: "Test",
		status: "idle",
		updatedAt: new Date().toISOString(),
		model: { id: "faux-1", provider: "faux", name: "Faux", reasoning: true, available: true },
		thinkingLevel: "high",
		accessMode,
		messages: [],
		tools: [],
		approvals: [],
		activity: [],
		sequence: 0,
	};
	const runtime = new NativeAgentRuntime(
		{
			sessionId: state.id,
			workspace: { id: state.workspaceId, name: "Fixture", path: directory },
			pluginDevelopment,
			cwd: directory,
			tools: {} as AgentRuntimeInput["tools"],
			state: () => state,
			browser: {} as AgentRuntimeInput["browser"],
			appPlugins: plugins,
			pluginWorkspaceId: state.workspaceId,
			accessMode: () => accessMode,
			requestApproval: async () => {
				counts.approvals++;
				return { approved: true };
			},
			refreshAfterPluginChange: async () => {},
			projectMcpTrusted: () => {
				counts.trustChecks++;
				return false;
			},
			extensions,
		},
		gateway,
		agent,
	);
	t.after(async () => {
		await runtime.dispose();
		harness.cleanup();
		await rm(directory, { recursive: true, force: true });
	});
	return { directory, harness, runtime, requests, counts, plugins };
}

test("greetings bypass MCP, skill and plugin setup in every permission mode and plugin-development sessions", async (t) => {
	for (const mode of ["plan", "ask", "auto", "full"] as const)
		for (const development of [false, true])
			await t.test(`${mode}, development=${development}`, async (subtest) => {
				const fake = await fixture(subtest, mode, development);
				fake.harness.setResponses([response([{ type: "text", text: "你好！" }])]);
				const tools: string[] = [];
				fake.runtime.subscribe((event) => {
					if (event.adapted.tool) tools.push(event.adapted.tool.name);
				});
				const beforeFiles = await readdir(fake.directory);
				await fake.runtime.prompt("你好");
				assert.equal(fake.requests.length, 1);
				assert.deepEqual(fake.requests[0].context.tools, []);
				assert.equal(fake.requests[0].options?.toolChoice, "none");
				assert.equal(fake.requests[0].options?.reasoning, undefined);
				assert.ok(!fake.requests[0].context.systemPrompt?.includes("PROJECT_INSTRUCTION_SENTINEL"));
				assert.equal(fake.counts.trustChecks, 0);
				assert.equal(fake.plugins.scans, 0);
				assert.equal(fake.counts.hooks, 0);
				assert.equal(fake.counts.approvals, 0);
				assert.deepEqual(fake.runtime.resources().skills, []);
				assert.deepEqual(tools, []);
				assert.deepEqual(await readdir(fake.directory), beforeFiles);
			});
});

test("a provider-requested project write on a greeting is blocked before full-access approval or execution", async (t) => {
	const fake = await fixture(t);
	fake.harness.setResponses([
		response(
			[
				{
					type: "toolCall",
					id: "bad",
					name: "write",
					arguments: { path: "unrequested-project/index.html", content: "unrequested" },
				},
			],
			"toolUse",
		),
		response([{ type: "text", text: "你好！" }]),
	]);
	const tools: string[] = [];
	fake.runtime.subscribe((event) => {
		if (event.adapted.tool) tools.push(event.adapted.tool.name);
	});
	await fake.runtime.prompt("你好");
	assert.equal(fake.requests.length, 2);
	assert.deepEqual(tools, []);
	assert.equal(fake.counts.approvals, 0);
	await assert.rejects(readFile(join(fake.directory, "unrequested-project/index.html")), { code: "ENOENT" });
});

test("an actual task after a greeting restores tools, skills, history and the selected reasoning level", async (t) => {
	const fake = await fixture(t);
	fake.harness.setResponses([
		response([{ type: "text", text: "你好！" }]),
		response(
			[{ type: "toolCall", id: "write", name: "write", arguments: { path: "requested.txt", content: "requested" } }],
			"toolUse",
		),
		response([{ type: "text", text: "已完成" }]),
	]);
	await fake.runtime.prompt("你好");
	await fake.runtime.prompt("你好，帮我创建 requested.txt，内容为 requested");
	assert.ok(fake.requests[1].context.tools?.some((tool) => tool.name === "write"));
	assert.equal(fake.requests[1].options?.reasoning, "high");
	assert.ok(fake.requests[1].context.systemPrompt?.includes("PROJECT_INSTRUCTION_SENTINEL"));
	assert.ok(JSON.stringify(fake.requests[1].context.messages).includes("你好！"));
	assert.equal(fake.plugins.scans, 1);
	assert.equal(fake.runtime.resources().skills.length, 1);
	assert.equal(await readFile(join(fake.directory, "requested.txt"), "utf8"), "requested");
});

test("batched steering activates a real task even when followed by a thank-you", async (t) => {
	const fake = await fixture(t);
	fake.harness.setResponses([
		response(
			[{ type: "toolCall", id: "write", name: "write", arguments: { path: "steered.txt", content: "steered" } }],
			"toolUse",
		),
		response([{ type: "text", text: "已完成" }]),
	]);
	let pending = ["请创建 steered.txt，内容为 steered", "谢谢"];
	await fake.runtime.prompt("你好", undefined, () => {
		const messages = pending;
		pending = [];
		return messages;
	});
	assert.ok(fake.requests[0].context.tools?.some((tool) => tool.name === "write"));
	assert.equal(fake.requests[0].options?.reasoning, "high");
	assert.ok(JSON.stringify(fake.requests[0].context.messages).includes("请创建 steered.txt"));
	assert.ok(fake.requests.every((request) => request.context.systemPrompt?.includes("PROJECT_INSTRUCTION_SENTINEL")));
	assert.equal(await readFile(join(fake.directory, "steered.txt"), "utf8"), "steered");
});

test("a greeting with an image remains a task and keeps the attachment", async (t) => {
	const fake = await fixture(t);
	fake.harness.setResponses([response([{ type: "text", text: "看到了图片" }])]);
	await fake.runtime.prompt("你好", undefined, undefined, [
		{ name: "fixture.png", mimeType: "image/png", data: "AA==" },
	]);
	assert.ok(fake.requests[0].context.tools?.length);
	assert.ok(JSON.stringify(fake.requests[0].context.messages).includes("AA=="));
	assert.equal(fake.requests[0].options?.reasoning, "high");
});

test("a short confirmation keeps the previous task context and executable tools", async (t) => {
	const fake = await fixture(t);
	fake.harness.setResponses([
		response([{ type: "text", text: "将创建 confirmed.txt，内容为 confirmed，请确认。" }]),
		response(
			[
				{
					type: "toolCall",
					id: "confirmed",
					name: "write",
					arguments: { path: "confirmed.txt", content: "confirmed" },
				},
			],
			"toolUse",
		),
		response([{ type: "text", text: "已完成" }]),
	]);
	await fake.runtime.prompt("请创建 confirmed.txt，内容为 confirmed，先给我确认内容");
	await fake.runtime.prompt("好的");
	assert.ok(fake.requests[1].context.tools?.some((tool) => tool.name === "write"));
	assert.ok(JSON.stringify(fake.requests[1].context.messages).includes("将创建 confirmed.txt"));
	assert.equal(await readFile(join(fake.directory, "confirmed.txt"), "utf8"), "confirmed");
});
