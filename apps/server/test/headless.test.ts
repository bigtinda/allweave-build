import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { NativeWorkspace } from "@allweave/kernel";
import { BrowserPolicy } from "../src/browser-policy.ts";
import { createHeadlessFetchTool, headlessStatus, resetHeadlessEngine } from "../src/headless.ts";

const workspace: NativeWorkspace = {
	root: process.cwd(),
	resolve: async (path) => path,
	read: async () => "",
	write: async () => {},
};

const context = { sessionId: "s", cwd: process.cwd(), workspace, signal: new AbortController().signal };

test(
	"built-in headless fetch uses Lightpanda and respects the browser policy",
	{ skip: process.platform === "win32" },
	async (t) => {
		const directory = await mkdtemp(join(tmpdir(), "allweave-headless-"));
		const binary = join(directory, "lightpanda");
		await writeFile(binary, "#!/bin/sh\nprintf '# Example page\\n\\nHello from Lightpanda.\\n'\n");
		await chmod(binary, 0o755);
		const previous = process.env.ALLWEAVE_LIGHTPANDA_BIN;
		process.env.ALLWEAVE_LIGHTPANDA_BIN = binary;
		resetHeadlessEngine();
		t.after(async () => {
			if (previous === undefined) delete process.env.ALLWEAVE_LIGHTPANDA_BIN;
			else process.env.ALLWEAVE_LIGHTPANDA_BIN = previous;
			resetHeadlessEngine();
			await rm(directory, { recursive: true, force: true });
		});

		assert.deepEqual(headlessStatus(), { available: true, engine: "lightpanda", path: binary });
		const tool = createHeadlessFetchTool(new BrowserPolicy());
		assert.ok(tool);
		assert.equal(tool.name, "web_fetch");
		const fetched = await tool.execute({ url: "https://example.com" }, context);
		assert.equal(fetched.isError, undefined);
		assert.match(fetched.content, /Hello from Lightpanda/u);
		const blocked = await tool.execute({ url: "http://127.0.0.1:9222" }, context);
		assert.equal(blocked.isError, true);
		assert.match(blocked.content, /loopback|allow list/u);
	},
);

test("headless fetch can be disabled", { skip: process.platform === "win32" }, async (t) => {
	const previous = process.env.ALLWEAVE_HEADLESS;
	process.env.ALLWEAVE_HEADLESS = "off";
	resetHeadlessEngine();
	t.after(() => {
		if (previous === undefined) delete process.env.ALLWEAVE_HEADLESS;
		else process.env.ALLWEAVE_HEADLESS = previous;
		resetHeadlessEngine();
	});
	assert.deepEqual(headlessStatus(), { available: false });
	assert.equal(createHeadlessFetchTool(new BrowserPolicy()), undefined);
});
