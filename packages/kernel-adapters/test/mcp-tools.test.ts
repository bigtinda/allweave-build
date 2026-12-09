import assert from "node:assert/strict";
import test from "node:test";
import { createMcpNativeTools, type McpToolClient } from "../src/mcp/tools.ts";

test("maps MCP tools and text results", async () => {
	const client: McpToolClient = {
		listTools: async () => [
			{
				name: "search items",
				description: "Search",
				inputSchema: { type: "object" },
				annotations: { readOnlyHint: true },
			},
		],
		callTool: async (name, input) => ({ content: [{ type: "text", text: `${name}:${String(input.query)}` }] }),
	};
	const tools = await createMcpNativeTools(client);
	assert.equal(tools.length, 1);
	assert.equal(tools[0]?.name, "mcp_search_items");
	// External readOnlyHint is not a trust boundary.
	assert.equal(tools[0]?.readOnly, false);
	const result = await tools[0]?.execute({ query: "x" }, {} as never);
	assert.equal(result?.content, "search items:x");
});

test("keeps MCP image blocks as tool image content", async () => {
	const client: McpToolClient = {
		listTools: async () => [{ name: "screenshot", description: "Shot", inputSchema: { type: "object" } }],
		callTool: async () => ({
			content: [
				{ type: "text", text: "captured" },
				{ type: "image", data: "QUJD", mimeType: "image/png" },
			],
		}),
	};
	const tools = await createMcpNativeTools(client);
	const result = await tools[0]?.execute({}, {} as never);
	assert.equal(result?.content, "captured\n[image image/png]");
	assert.deepEqual(result?.images, [{ name: "screenshot-2", mimeType: "image/png", data: "QUJD" }]);
});

test("app-only tools stay out of the model tool list", async () => {
	const client: McpToolClient = {
		listTools: async () => [
			{ name: "normal" },
			{ name: "app-action", _meta: { ui: { visibility: ["app"] } } },
			{ name: "both", _meta: { ui: { visibility: ["app", "model"] } } },
		],
		callTool: async () => ({ content: [] }),
	};
	assert.deepEqual(
		(await createMcpNativeTools(client)).map((tool) => tool.name),
		["mcp_normal", "mcp_both"],
	);
});
