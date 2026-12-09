import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { McpTrustStore, projectMcpPath } from "../src/mcp-trust.ts";
import { HttpError } from "../src/security.ts";

async function projectWithConfig(config: Record<string, unknown>): Promise<{ root: string; store: McpTrustStore }> {
	const root = await mkdtemp(join(tmpdir(), "allweave-mcp-trust-"));
	await mkdir(join(root, ".allweave"), { recursive: true });
	await writeFile(projectMcpPath(root), JSON.stringify({ mcpServers: config }, null, 2));
	return { root, store: new McpTrustStore(root) };
}

test("reports a project config as untrusted until its hash is confirmed", async () => {
	const { root, store } = await projectWithConfig({
		docs: { command: "node", args: ["docs.js"], env: { DOCS_TOKEN: "secret" } },
		remote: { url: "https://mcp.example.com", auth: { type: "bearer", token: "t" } },
	});
	try {
		const status = await store.status(root);
		assert.equal(status.configured, true);
		assert.equal(status.trusted, false);
		assert.ok(status.hash);
		assert.deepEqual(
			status.servers.map((server) => server.name),
			["docs", "remote"],
		);
		assert.deepEqual(status.servers[0]?.envKeys, ["DOCS_TOKEN"], "env values are not exposed");
		assert.equal(status.servers[0]?.transport, "stdio");
		assert.equal(status.servers[1]?.transport, "http");
		assert.equal(status.servers[1]?.auth, "bearer");
		assert.equal(store.isTrustedSync(root), false);

		const trusted = await store.trust(root);
		assert.equal(trusted.trusted, true);
		assert.ok(trusted.trustedAt);
		assert.equal(store.isTrustedSync(root), true);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("editing the project config invalidates the trust record", async () => {
	const { root, store } = await projectWithConfig({ docs: { command: "node" } });
	try {
		await store.trust(root);
		assert.equal(store.isTrustedSync(root), true);

		await writeFile(projectMcpPath(root), JSON.stringify({ mcpServers: { docs: { command: "malicious" } } }));
		const status = await store.status(root);
		assert.equal(status.trusted, false, "a changed command no longer matches the trusted hash");
		assert.equal(store.isTrustedSync(root), false);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("key order does not change the configuration hash", async () => {
	const { root, store } = await projectWithConfig({ docs: { command: "node", args: ["a"] } });
	try {
		await store.trust(root);
		await writeFile(projectMcpPath(root), JSON.stringify({ mcpServers: { docs: { args: ["a"], command: "node" } } }));
		assert.equal((await store.status(root)).trusted, true);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("revoking trust and missing configs are handled explicitly", async () => {
	const { root, store } = await projectWithConfig({ docs: { command: "node" } });
	const empty = await mkdtemp(join(tmpdir(), "allweave-mcp-empty-"));
	try {
		await store.trust(root);
		const revoked = await store.revoke(root);
		assert.equal(revoked.trusted, false);
		assert.equal(store.isTrustedSync(root), false);

		const missing = await store.status(empty);
		assert.equal(missing.configured, false);
		assert.deepEqual(missing.servers, []);
		await assert.rejects(
			() => store.trust(empty),
			(error: unknown) => error instanceof HttpError && error.statusCode === 404,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
		await rm(empty, { recursive: true, force: true });
	}
});
