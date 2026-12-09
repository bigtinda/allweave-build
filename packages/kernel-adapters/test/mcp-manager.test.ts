import assert from "node:assert/strict";
import test from "node:test";
import type { McpServerConfig } from "../src/mcp/config.ts";
import { createMcpManager } from "../src/mcp/manager.ts";

test("connects servers concurrently and reports failures", async () => {
	const servers = new Map<string, McpServerConfig>([
		["a", { command: "a" }],
		["b", { command: "b" }],
		["c", { command: "c" }],
	]);
	const closed: string[] = [];
	const manager = await createMcpManager({
		servers,
		connect: async (name) => {
			if (name === "c") throw new Error("boom");
			return {
				name,
				client: {
					listTools: async () => [{ name: "echo", annotations: { readOnlyHint: true } }],
					callTool: async () => ({ content: [{ type: "text", text: name }] }),
				},
				close: async () => {
					closed.push(name);
				},
			};
		},
	});
	assert.deepEqual(manager.tools.map((tool) => tool.name).sort(), ["mcp__a__echo", "mcp__b__echo"]);
	assert.equal(manager.tools[0]?.readOnly, false);
	assert.equal(manager.diagnostics.length, 1);
	assert.match(manager.diagnostics[0] ?? "", /boom/u);
	await manager.close();
	assert.deepEqual(closed.sort(), ["a", "b"]);
});

test("reconnects a dropped transport once and retries the tool call", async () => {
	let connections = 0;
	const closed: number[] = [];
	const manager = await createMcpManager({
		servers: new Map([["a", { command: "a" }]]),
		connect: async (name) => {
			connections += 1;
			const generation = connections;
			return {
				name,
				client: {
					listTools: async () => [{ name: "echo" }],
					callTool: async (_tool, input) => {
						if (generation === 1) throw new Error("transport closed");
						return { content: [{ type: "text", text: String(input.value) }] };
					},
				},
				close: async () => {
					closed.push(generation);
				},
			};
		},
	});
	const tool = manager.tools[0];
	assert.ok(tool);
	const result = await tool.execute({ value: "recovered" }, {} as never);
	assert.equal(result.content, "recovered");
	assert.equal(connections, 2, "the transport is re-established once");
	assert.deepEqual(closed, [1], "the broken connection is closed");
	await manager.close();
});

test("does not retry authorization or schema failures", async () => {
	let connections = 0;
	const manager = await createMcpManager({
		servers: new Map([["a", { command: "a" }]]),
		connect: async (name) => {
			connections += 1;
			return {
				name,
				client: {
					listTools: async () => [{ name: "echo" }],
					callTool: async () => {
						throw new Error("401 unauthorized");
					},
				},
				close: async () => {},
			};
		},
	});
	const tool = manager.tools[0];
	assert.ok(tool);
	await assert.rejects(tool.execute({}, {} as never), /unauthorized/u);
	assert.equal(connections, 1, "an auth failure must not trigger a reconnect");
	await manager.close();
});

test("explicit reconnect re-establishes a server", async () => {
	let connections = 0;
	const manager = await createMcpManager({
		servers: new Map([["a", { command: "a" }]]),
		connect: async (name) => {
			connections += 1;
			return {
				name,
				client: { listTools: async () => [{ name: "echo" }], callTool: async () => ({ content: [] }) },
				close: async () => {},
			};
		},
	});
	assert.equal(await manager.reconnect("a"), true);
	assert.equal(connections, 2);
	assert.equal(await manager.reconnect("missing"), false);
	await manager.close();
});

test("exposes resource and prompt tools only when the server supports them", async () => {
	const manager = await createMcpManager({
		servers: new Map([
			["full", { command: "full" }],
			["tools-only", { command: "tools-only" }],
		]),
		connect: async (name) => ({
			name,
			client:
				name === "full"
					? {
							listTools: async () => [{ name: "echo" }],
							callTool: async () => ({ content: [] }),
							listResources: async () => [{ uri: "file:///a.md", name: "a" }],
							readResource: async (uri: string) => ({ contents: [{ type: "text", text: `body of ${uri}` }] }),
							listPrompts: async () => [{ name: "summarize", arguments: [{ name: "topic", required: true }] }],
							getPrompt: async (prompt: string, args: Record<string, string>) => ({
								description: "Summarize",
								messages: [{ role: "user", text: `${prompt}:${args.topic}` }],
							}),
						}
					: {
							listTools: async () => [{ name: "echo" }],
							callTool: async () => ({ content: [] }),
						},
			close: async () => {},
		}),
	});
	const names = manager.tools.map((tool) => tool.name).sort();
	assert.deepEqual(names, [
		"mcp__full__echo",
		"mcp__full__prompts_get",
		"mcp__full__prompts_list",
		"mcp__full__resources_list",
		"mcp__full__resources_read",
		"mcp__tools-only__echo",
	]);

	const resources = manager.tools.find((tool) => tool.name === "mcp__full__resources_list");
	assert.equal(resources?.readOnly, true);
	assert.match((await resources?.execute({}, {} as never))?.content ?? "", /file:\/\/\/a\.md/u);

	const read = manager.tools.find((tool) => tool.name === "mcp__full__resources_read");
	assert.equal((await read?.execute({ uri: "file:///b.md" }, {} as never))?.content, "body of file:///b.md");

	const prompt = manager.tools.find((tool) => tool.name === "mcp__full__prompts_get");
	assert.equal(
		(await prompt?.execute({ name: "summarize", arguments: { topic: "roadmap" } }, {} as never))?.content,
		"Summarize\n\nuser: summarize:roadmap",
	);
	await manager.close();
});
