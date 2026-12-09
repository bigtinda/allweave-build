import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoverAgentResources } from "@allweave/kernel";
import { loadMcpConfig } from "@allweave/kernel-adapters";
import { strToU8, zipSync } from "fflate";
import type { RegistryServer } from "../../shared/src/marketplace.ts";
import { createApp } from "../src/bootstrap/create-app.ts";
import { unpackBundle } from "../src/marketplace/archive.ts";
import { inspectBundle } from "../src/marketplace/bundles.ts";
import type { MarketFetch } from "../src/marketplace/network.ts";
import { registryConfiguration } from "../src/marketplace/registry.ts";
import { PluginMarketplace } from "../src/marketplace/service.ts";

const sha = "a".repeat(40);
const nextSha = "b".repeat(40);
const server: RegistryServer = {
	name: "io.github.fixture/docs",
	title: "Fixture Docs",
	description: "Local fixture",
	version: "1.0.0",
	remotes: [
		{
			type: "streamable-http",
			url: "https://docs.example/mcp",
			headers: [
				{
					name: "Authorization",
					value: "Bearer {token}",
					variables: { token: { isRequired: true, isSecret: true } },
				},
			],
		},
	],
};
const skill = "---\nname: fixture-skill\ndescription: Local skill fixture\n---\nRead references/guide.md";
function fakeSources() {
	let commit = sha;
	let version = "1.0.0";
	const requests: string[] = [];
	const fetcher: MarketFetch = async (input) => {
		const url = String(input);
		requests.push(url);
		if (url.includes("registry.modelcontextprotocol.io/v0.1/servers/"))
			return Response.json({
				server: { ...server, version },
				_meta: { "io.modelcontextprotocol.registry/official": { status: "active" } },
			});
		if (url.includes("registry.modelcontextprotocol.io/v0.1/servers?"))
			return Response.json({
				servers: [
					{ server, _meta: { "io.modelcontextprotocol.registry/official": { status: "active" } } },
					{
						server: { ...server, name: "deprecated" },
						_meta: { "io.modelcontextprotocol.registry/official": { status: "deprecated" } },
					},
				],
				metadata: { nextCursor: "next-fixture" },
			});
		if (url === "https://api.github.com/repos/fixture/skills") return Response.json({ default_branch: "main" });
		if (url.includes("/commits/")) return Response.json({ sha: commit });
		if (url.includes("/git/trees/"))
			return Response.json({
				tree: [
					{ path: "skills/demo/SKILL.md", type: "blob", mode: "100644", size: skill.length },
					{ path: "skills/demo/references/guide.md", type: "blob", mode: "100644", size: 5 },
					{ path: "LICENSE", type: "blob", mode: "100644", size: 10 },
					{ path: "other/SKILL.md", type: "blob", mode: "100644", size: 10 },
				],
			});
		if (url.startsWith("https://raw.githubusercontent.com/fixture/skills/"))
			return new Response(
				url.endsWith("SKILL.md") ? skill : url.endsWith("LICENSE") ? "MIT fixture license" : "guide",
			);
		throw new Error(`Unexpected network request: ${url}`);
	};
	return {
		fetcher,
		requests,
		update() {
			commit = nextSha;
			version = "2.0.0";
		},
	};
}
function bundle(extra: Record<string, unknown> = {}, files: Record<string, string> = {}) {
	return Buffer.from(
		zipSync({
			"manifest.json": strToU8(
				JSON.stringify({
					manifest_version: "0.3",
					name: "fixture-bundle",
					version: "1.0.0",
					description: "Fixture",
					author: { name: "Fixture" },
					server: {
						type: "node",
						entry_point: "server/main.js",
						mcp_config: {
							command: "node",
							// biome-ignore lint/suspicious/noTemplateCurlyInString: MCPB runtime substitution syntax.
							args: ["${__dirname}/server/main.js"],
							// biome-ignore lint/suspicious/noTemplateCurlyInString: MCPB runtime substitution syntax.
							env: { TOKEN: "${user_config.token}" },
						},
					},
					user_config: { token: { type: "string", title: "Token", required: true, sensitive: true } },
					...extra,
				}),
			),
			"server/main.js": strToU8("throw new Error('must not execute during install');"),
			...Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)])),
		}),
	);
}

test("Registry discovery preserves pagination and excludes deprecated versions", async () => {
	const source = fakeSources();
	const market = new PluginMarketplace("unused", "unused", source.fetcher);
	const page = await market.searchRegistry("docs", "cursor");
	assert.equal(page.servers.length, 1);
	assert.equal(page.nextCursor, "next-fixture");
	assert.ok(source.requests[0].includes("version=latest"));
	assert.ok(source.requests[0].includes("cursor=cursor"));
	await assert.rejects(market.searchRegistry("ab"), { statusCode: 400 });
});

test("Registry installs, toggles, updates and uninstalls without exposing credentials or replacing manual servers", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-market-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const agent = join(root, "agent");
	await mkdir(agent);
	await writeFile(
		join(agent, "mcp.json"),
		JSON.stringify({ extra: true, mcpServers: { manual: { command: "node", args: ["manual.js"] } } }),
	);
	const source = fakeSources();
	const market = new PluginMarketplace(root, agent, source.fetcher);
	const preview = await market.previewRegistry(server.name, server.version, "remote:0");
	assert.equal(preview.fields[0].secret, true);
	await assert.rejects(market.install(preview.token, {}), { statusCode: 400 });
	const installed = await market.install(preview.token, { "header.0.token": "private-token" });
	const config = loadMcpConfig({ agentDir: agent, cwd: root, projectTrusted: false });
	assert.equal(config.servers.get(installed.id)?.headers?.Authorization, "Bearer private-token");
	assert.ok(config.servers.has("manual"));
	assert.ok(!JSON.stringify(await market.list()).includes("private-token"));
	await market.setEnabled(installed.id, false);
	assert.ok(!loadMcpConfig({ agentDir: agent, cwd: root, projectTrusted: false }).servers.has(installed.id));
	source.update();
	const update = await market.updatePreview(installed.id);
	assert.equal(update.available, true);
	assert.equal(update.preview?.version, "2.0.0");
	assert.ok(update.preview);
	await market.install(update.preview.token, { "header.0.token": "new-token" });
	assert.equal((await market.list())[0].enabled, false);
	assert.ok(!loadMcpConfig({ agentDir: agent, cwd: root, projectTrusted: false }).servers.has(installed.id));
	await market.setEnabled(installed.id, true);
	await market.uninstall(installed.id);
	assert.deepEqual(await market.list(), []);
	const saved = JSON.parse(await readFile(join(agent, "mcp.json"), "utf8"));
	assert.equal(saved.extra, true);
	assert.ok(saved.mcpServers.manual);
	await assert.rejects(market.install(preview.token, {}), { statusCode: 410 });
});

test("manual edits and corrupt MCP configuration are preserved", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-market-config-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const agent = join(root, "agent");
	const market = new PluginMarketplace(root, agent, fakeSources().fetcher);
	const preview = await market.previewRegistry(server.name, server.version, "remote:0");
	const entry = await market.install(preview.token, { "header.0.token": "secret" });
	await writeFile(join(agent, "mcp.json"), JSON.stringify({ mcpServers: { [entry.id]: { command: "changed" } } }));
	await assert.rejects(market.uninstall(entry.id), { statusCode: 409 });
	await writeFile(join(agent, "mcp.json"), "{broken");
	await assert.rejects(market.setEnabled(entry.id, false), { statusCode: 409 });
	assert.equal(await readFile(join(agent, "mcp.json"), "utf8"), "{broken");
});

test("GitHub Skills are pinned, preserve companion files and licenses, and support the full install lifecycle", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-github-skill-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const source = fakeSources();
	const agent = join(root, "agent");
	const market = new PluginMarketplace(root, agent, source.fetcher);
	const listing = await market.githubSkills("fixture/skills");
	assert.equal(listing.commit, sha);
	assert.equal(listing.skills.length, 2);
	const preview = await market.previewGithub({ repository: "fixture/skills", path: "skills/demo" }, sha);
	const entry = await market.install(preview.token, {});
	assert.equal((await discoverAgentResources(agent))[0].name, "fixture-skill");
	assert.equal(await readFile(join(agent, "skills", entry.id, "references/guide.md"), "utf8"), "guide");
	assert.equal(
		await readFile(join(agent, "skills", entry.id, "REPOSITORY-LICENSE.txt"), "utf8"),
		"MIT fixture license",
	);
	await market.setEnabled(entry.id, false);
	assert.deepEqual(await discoverAgentResources(agent), []);
	await market.setEnabled(entry.id, true);
	assert.equal((await discoverAgentResources(agent)).length, 1);
	source.update();
	const update = await market.updatePreview(entry.id);
	assert.equal(update.preview?.version, nextSha);
	await market.setEnabled(entry.id, false);
	assert.ok(update.preview);
	await market.install(update.preview.token, {});
	assert.equal((await market.list())[0].enabled, false);
	assert.deepEqual(await discoverAgentResources(agent), []);
	await market.setEnabled(entry.id, true);
	assert.equal((await discoverAgentResources(agent)).length, 1);
	await assert.rejects(market.previewGithub({ repository: "fixture/skills", path: "skills/demo" }, sha), {
		statusCode: 409,
	});
	assert.ok(
		source.requests
			.filter((url) => url.startsWith("https://raw."))
			.every((url) => url.includes(sha) || url.includes(nextSha)),
	);
	await market.uninstall(entry.id);
	assert.deepEqual(await discoverAgentResources(agent), []);
	assert.ok((await readdir(join(agent, "marketplace-backups"))).length > 0);
});

test("MCP Bundle installs files and resolves secrets without running code", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-mcpb-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const agent = join(root, "agent");
	const market = new PluginMarketplace(root, agent);
	const preview = market.previewBundle(bundle());
	assert.equal(preview.fields[0].secret, true);
	const entry = await market.install(preview.token, { token: "bundle-secret" });
	const config = loadMcpConfig({ agentDir: agent, cwd: root, projectTrusted: false }).servers.get(entry.id);
	assert.equal(config?.command, process.execPath);
	assert.equal(config?.env?.TOKEN, "bundle-secret");
	assert.ok(config?.args?.[0].endsWith("server/main.js") || config?.args?.[0].endsWith("server\\main.js"));
	assert.ok(!JSON.stringify(await market.list()).includes("bundle-secret"));
	await market.uninstall(entry.id);
	assert.deepEqual(await market.list(), []);
});

test("archive validation rejects traversal, Windows aliases, duplicates, symlinks and decompression bombs", () => {
	for (const path of ["../escape", "/absolute", "C:/escape", "file:ads", "CON.txt", "folder./file"]) {
		assert.throws(() => unpackBundle(Buffer.from(zipSync({ [path]: strToU8("bad") }))), { statusCode: 400 });
	}
	assert.throws(() => unpackBundle(Buffer.from(zipSync({ "A.txt": strToU8("a"), "a.txt": strToU8("b") }))), {
		statusCode: 400,
	});
	const linked = Buffer.from(zipSync({ link: strToU8("target") }));
	const central = linked.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
	linked.writeUInt32LE((0o120777 << 16) >>> 0, central + 38);
	assert.throws(() => unpackBundle(linked), { statusCode: 400 });
	const bomb = Buffer.from(zipSync({ big: strToU8("x") }));
	bomb.writeUInt32LE(129 * 1024 * 1024, bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
	assert.throws(() => unpackBundle(bomb), { statusCode: 413 });
	assert.throws(() => unpackBundle(Buffer.from("bad zip")), { statusCode: 400 });
});

test("bundle compatibility and runtime placeholders are validated", () => {
	assert.throws(() => inspectBundle(bundle({ compatibility: { platforms: ["darwin"] } })), { statusCode: 400 });
	const valid = inspectBundle(bundle());
	assert.throws(() => valid.build({}, "D:\\fixture"), { statusCode: 400 });
	assert.equal(valid.build({ token: "x" }, "D:\\fixture").env?.TOKEN, "x");
	assert.throws(
		() =>
			registryConfiguration(
				{ ...server, remotes: [{ type: "streamable-http", url: "http://localhost/mcp" }] },
				"remote:0",
			),
		{ statusCode: 400 },
	);
});

test("marketplace routes register once and retain the local origin boundary", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-market-routes-"));
	const { app } = await createApp({ directory: join(root, "data"), roots: [root], port: 8787, logger: false });
	t.after(async () => {
		await app.close();
		await rm(root, { recursive: true, force: true });
	});
	const headers = { host: "127.0.0.1:8787", origin: "http://127.0.0.1:5173" };
	const response = await app.inject({ method: "GET", url: "/api/marketplace/installed", headers });
	assert.equal(response.statusCode, 200, response.body);
	assert.deepEqual(response.json(), []);
	const denied = await app.inject({
		method: "POST",
		url: "/api/marketplace/install",
		headers: { ...headers, origin: "https://evil.example" },
		payload: {},
	});
	assert.equal(denied.statusCode, 403);
	const invalid = await app.inject({ method: "POST", url: "/api/marketplace/bundles/preview", headers, payload: {} });
	assert.equal(invalid.statusCode, 400);
});

test("bundle configuration expands Windows overrides and multiple paths while keeping supplied values literal", () => {
	const pathVariable = "$" + "{user_config.paths}";
	const tokenVariable = "$" + "{user_config.token}";
	const directoryVariable = "$" + "{__dirname}";
	const inspected = inspectBundle(
		bundle({
			server: {
				type: "node",
				entry_point: "server/main.js",
				mcp_config: {
					command: "node",
					args: ["wrong-platform"],
					env: { TOKEN: tokenVariable, COMMON: "retained" },
					platform_overrides: {
						win32: { args: [`${directoryVariable}/server/main.js`, pathVariable], env: { WINDOWS: "true" } },
					},
				},
			},
			user_config: {
				token: { type: "string", title: "Token", sensitive: true },
				paths: {
					type: "directory",
					title: "Paths",
					multiple: true,
					required: true,
					default: [`${directoryVariable}/data`],
				},
			},
		}),
	);
	const result = inspected.build({ token: tokenVariable, paths: "C:\\one\nD:\\two words" }, "D:\\fixture");
	assert.deepEqual(result.args, ["D:\\fixture/server/main.js", "C:\\one", "D:\\two words"]);
	assert.deepEqual(result.env, { TOKEN: tokenVariable, COMMON: "retained", WINDOWS: "true" });
	assert.deepEqual(inspected.build({}, "D:\\fixture").args, ["D:\\fixture/server/main.js", "D:\\fixture/data"]);
	assert.throws(() => inspected.build({ paths: "\n" }, "D:\\fixture"), { statusCode: 400 });
});

test("damaged installation records never trigger configuration writes", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "allweave-market-state-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	await mkdir(join(root, "marketplace"));
	await writeFile(
		join(root, "marketplace/installed.json"),
		JSON.stringify({ version: 1, installed: [{ id: `market-${"a".repeat(20)}`, enabled: "invalid" }] }),
	);
	const market = new PluginMarketplace(root, join(root, "agent"));
	await assert.rejects(market.list(), { statusCode: 409 });
	await assert.rejects(market.uninstall(`market-${"a".repeat(20)}`), { statusCode: 409 });
});
