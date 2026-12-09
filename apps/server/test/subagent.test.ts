import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LocalWorkspace, type NativeModelGateway, type NativeTool } from "@allweave/kernel";
import { createSubagentTool } from "../src/sessions/subagent.ts";

/** Gateway that answers each request with one assistant message. */
function gateway(replies: string[]): NativeModelGateway {
	let calls = 0;
	return {
		async *stream(_request: unknown): AsyncIterable<unknown> {
			const text = replies[Math.min(calls, replies.length - 1)];
			calls += 1;
			yield { type: "text", delta: text };
			yield { type: "done", result: { text, thinking: "", toolCalls: [], stopReason: "stop" } };
		},
	} as unknown as NativeModelGateway;
}

function readOnlyTool(name: string, content: string): NativeTool {
	return {
		name,
		description: name,
		parameters: { type: "object", properties: {} },
		readOnly: true,
		execute: async () => ({ content }),
	};
}

test("delegates a task to a read-only loop and returns its answer", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-subagent-"));
	const model = gateway(["the subagent answer"]);
	try {
		await writeFile(join(directory, "notes.md"), "context");
		const tool = createSubagentTool({
			sessionId: "session",
			cwd: directory,
			gateway: model,
			workspace: new LocalWorkspace(directory),
			tools: [readOnlyTool("read", "file contents")],
		});
		assert.equal(tool.readOnly, true);
		const result = await tool.execute({ task: "summarise the notes" }, {
			signal: new AbortController().signal,
		} as never);
		assert.equal(result.content, "the subagent answer");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("rejects an empty task and refuses to run without read-only tools", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-subagent-guard-"));
	try {
		const model = gateway(["unused"]);
		const tool = createSubagentTool({
			sessionId: "session",
			cwd: directory,
			gateway: model,
			workspace: new LocalWorkspace(directory),
			tools: [{ ...readOnlyTool("write", "x"), readOnly: false }],
		});
		assert.equal((await tool.execute({ task: "" }, { signal: new AbortController().signal } as never)).isError, true);
		const blocked = await tool.execute({ task: "do something" }, { signal: new AbortController().signal } as never);
		assert.equal(blocked.isError, true);
		assert.match(blocked.content, /只读工具/u);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
