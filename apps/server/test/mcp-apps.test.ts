import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appSandboxCsp } from "../src/marketplace/app-sandbox.ts";
import { type AppConnection, appResourceUri, McpApps } from "../src/marketplace/apps.ts";

const tool = {
	name: "chart",
	title: "Chart",
	inputSchema: { type: "object" as const, properties: {} },
	_meta: { ui: { resourceUri: "ui://fixture/chart.html" } },
};
function fakeConnection() {
	const calls: string[] = [];
	let closed = 0;
	const connection: AppConnection = {
		protocolClient: {
			listResources: async () => ({ resources: [] }),
			listTools: async () => ({
				tools: [
					tool,
					{
						name: "model-only",
						inputSchema: { type: "object", properties: {} },
						_meta: { ui: { visibility: ["model"] } },
					},
				],
			}),
			readResource: async ({ uri }) => ({
				contents: [
					{
						uri,
						mimeType: "text/html;profile=mcp-app",
						text: "<html><body>Local chart</body></html>",
						_meta: { ui: { csp: { resourceDomains: ["https://cdn.example.com"] } } },
					},
				],
			}),
			callTool: async ({ name }) => {
				calls.push(name);
				return { content: [{ type: "text", text: "fixture result" }], structuredContent: { count: 3 } };
			},
		},
		close: async () => {
			closed++;
		},
	};
	return { connection, calls, closed: () => closed };
}

test("MCP Apps retain metadata, isolate UI on another origin, and reuse one connection per open view", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-mcp-app-"));
	await writeFile(
		join(root, "mcp.json"),
		JSON.stringify({ mcpServers: { fixture: { command: "node", args: ["fixture.js"] } } }),
	);
	const fake = fakeConnection();
	const apps = new McpApps({
		agentDirectory: root,
		trusted: () => false,
		origins: ["http://127.0.0.1:5173"],
		connect: async () => fake.connection,
	});
	t.after(async () => {
		await apps.close();
		await rm(root, { recursive: true, force: true });
	});
	assert.deepEqual(apps.servers(root), ["fixture"]);
	const available = await apps.tools(root, "fixture");
	assert.equal(available[0].resourceUri, "ui://fixture/chart.html");
	assert.equal(fake.closed(), 1);
	const view = await apps.open(root, "fixture", "chart", {});
	assert.equal(view.result.structuredContent?.count, 3);
	assert.notEqual(new URL(view.sandboxUrl).port, "5173");
	const sandbox = await fetch(`${view.sandboxUrl}?host=${encodeURIComponent("http://127.0.0.1:5173")}`);
	assert.equal(sandbox.status, 200);
	const policy = sandbox.headers.get("content-security-policy") ?? "";
	assert.ok(policy.includes("frame-ancestors http://127.0.0.1:5173"));
	assert.ok(policy.includes("connect-src 'none'"));
	assert.equal((await fetch(`${view.sandboxUrl}?host=https://evil.example`)).status, 403);
	await apps.call(view.id, "chart", {});
	await assert.rejects(apps.call(view.id, "model-only", {}), { statusCode: 403 });
	await assert.rejects(apps.read(view.id, "file:///secret"), { statusCode: 403 });
	assert.deepEqual(fake.calls, ["chart", "chart"]);
	await apps.closeView(view.id);
	assert.throws(() => apps.get(view.id), { statusCode: 410 });
});

test("MCP Apps reject untrusted project configuration and invalidate open views after config changes", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-mcp-app-trust-"));
	const agent = join(root, "agent");
	await mkdir(agent);
	await mkdir(join(root, ".allweave"));
	await writeFile(
		join(root, ".allweave/mcp.json"),
		JSON.stringify({ mcpServers: { untrusted: { command: "node" } } }),
	);
	await writeFile(join(agent, "mcp.json"), JSON.stringify({ mcpServers: { fixture: { command: "node" } } }));
	const fake = fakeConnection();
	const apps = new McpApps({
		agentDirectory: agent,
		trusted: () => false,
		origins: ["http://127.0.0.1:5173"],
		connect: async () => fake.connection,
	});
	t.after(async () => {
		await apps.close();
		await rm(root, { recursive: true, force: true });
	});
	assert.deepEqual(apps.servers(root), ["fixture"]);
	await assert.rejects(apps.open(root, "untrusted", "chart", {}), { statusCode: 404 });
	const view = await apps.open(root, "fixture", "chart", {});
	await writeFile(join(agent, "mcp.json"), JSON.stringify({ mcpServers: { fixture: { command: "changed" } } }));
	assert.throws(() => apps.get(view.id), { statusCode: 409 });
});

test("MCP Apps validate resource URIs and CSP sources", () => {
	assert.equal(appResourceUri({ ui: { resourceUri: "file:///secret" } }), undefined);
	assert.equal(appResourceUri({ ui: { resourceUri: "ui://chart" } }), "ui://chart");
	for (const source of [
		"http://127.0.0.1:8787",
		"https://127.0.0.1",
		"https://localhost",
		"*",
		"https://cdn.example.com; connect-src *",
	]) {
		assert.throws(() => appSandboxCsp({ resourceDomains: [source] }, ["http://127.0.0.1:5173"]), { statusCode: 400 });
	}
	assert.ok(
		appSandboxCsp({ resourceDomains: ["https://*.example.com"] }, ["http://127.0.0.1:5173"]).includes(
			"https://*.example.com",
		),
	);
});
