import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LspClient, loadLspConfig, serverFor } from "../src/lsp.ts";

const fakeServer = `
const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = require("vscode-languageserver-protocol/node");
const connection = createMessageConnection(new StreamMessageReader(process.stdin), new StreamMessageWriter(process.stdout));
connection.onRequest("initialize", () => ({ capabilities: { textDocumentSync: 1 } }));
connection.onNotification("initialized", () => {});
connection.onNotification("textDocument/didOpen", (params) => {
	connection.sendNotification("textDocument/publishDiagnostics", {
		uri: params.textDocument.uri,
		diagnostics: [
			{ range: { start: { line: 1, character: 4 }, end: { line: 1, character: 9 } }, severity: 1, message: "fake error", source: "fake" },
		],
	});
});
connection.onRequest("shutdown", () => null);
connection.onNotification("exit", () => process.exit(0));
connection.listen();
`;

test("loads configured language servers and skips malformed entries", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-lsp-"));
	try {
		await writeFile(
			join(directory, "lsp.json"),
			JSON.stringify({
				servers: {
					ts: { command: "typescript-language-server", args: ["--stdio"], extensions: [".ts", ".tsx"] },
					broken: { command: "", extensions: [] },
				},
			}),
		);
		const config = await loadLspConfig(directory);
		assert.deepEqual(Object.keys(config.servers), ["ts"]);
		assert.deepEqual(serverFor(config, "src/app.ts")?.config.extensions, [".ts", ".tsx"]);
		assert.equal(serverFor(config, "src/style.css"), undefined);

		await rm(join(directory, "lsp.json"));
		assert.deepEqual((await loadLspConfig(directory)).servers, {});
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("talks to a language server and returns published diagnostics", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".lsp-test-"));
	try {
		const serverPath = join(directory, "fake-server.cjs");
		await writeFile(serverPath, fakeServer);
		await writeFile(join(directory, "app.ts"), "const value = 1;\nconst other = value;\n");
		const client = new LspClient("fake", directory, {
			command: process.execPath,
			args: [serverPath, "--probe"],
			extensions: [".ts"],
		});
		try {
			const diagnostics = await client.diagnosticsFor(join(directory, "app.ts"));
			assert.deepEqual(diagnostics, [
				{ line: 2, character: 5, severity: "error", message: "fake error", source: "fake" },
			]);
		} finally {
			await client.dispose();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
