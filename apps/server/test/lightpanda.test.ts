import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { NativeWorkspace } from "@allweave/kernel";
import { BrowserPolicy } from "../src/browser-policy.ts";
import { createLightpandaFetchTool } from "../src/lightpanda.ts";

const workspace: NativeWorkspace = {
	root: process.cwd(),
	resolve: async (path) => path,
	read: async () => "",
	write: async () => {},
};

test(
	"lightpanda fetch is optional and respects the browser host policy",
	{ skip: process.platform === "win32" },
	async (t) => {
		const directory = await mkdtemp(join(tmpdir(), "allweave-lightpanda-"));
		const binary = join(directory, "lightpanda");
		await writeFile(binary, "#!/bin/sh\nprintf '# Example page\\n\\nHello from Lightpanda.\\n'\n");
		await chmod(binary, 0o755);
		const previous = process.env.LIGHTPANDA_BIN;
		process.env.LIGHTPANDA_BIN = binary;
		t.after(async () => {
			if (previous === undefined) delete process.env.LIGHTPANDA_BIN;
			else process.env.LIGHTPANDA_BIN = previous;
			await rm(directory, { recursive: true, force: true });
		});
		const tool = createLightpandaFetchTool(new BrowserPolicy());
		assert.ok(tool);
		const context = { sessionId: "s", cwd: process.cwd(), workspace, signal: new AbortController().signal };
		const fetched = await tool.execute({ url: "https://example.com" }, context);
		assert.equal(fetched.isError, undefined);
		assert.match(fetched.content, /Hello from Lightpanda/u);
		const blocked = await tool.execute({ url: "http://127.0.0.1:9222" }, context);
		assert.equal(blocked.isError, true);
		assert.match(blocked.content, /blocked/u);
	},
);
