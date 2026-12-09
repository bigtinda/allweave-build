import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WorkspaceEvents, type WorkspaceFileChange } from "../src/workspace-events.ts";

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error("timed out waiting for a workspace event");
}

test("reports a debounced change for a saved file", async () => {
	const root = await mkdtemp(join(tmpdir(), "allweave-events-"));
	const events = new WorkspaceEvents();
	try {
		const received: WorkspaceFileChange[] = [];
		const unsubscribe = events.subscribe("workspace", root, (change) => received.push(change));
		await writeFile(join(root, "notes.md"), "one");
		await waitFor(() => received.some((change) => change.path === "notes.md"));
		assert.deepEqual(
			received.filter((change) => change.path === "notes.md"),
			[{ type: "file.changed", path: "notes.md" }],
			"a save burst yields one event",
		);
		unsubscribe();
		await writeFile(join(root, "after-unsubscribe.md"), "two");
		const before = received.length;
		await new Promise((resolve) => setTimeout(resolve, 600));
		assert.equal(received.length, before, "no events after unsubscribe");
	} finally {
		events.closeAll();
		await rm(root, { recursive: true, force: true });
	}
});

test("ignores dependency and configuration folders", async () => {
	const root = await mkdtemp(join(tmpdir(), "allweave-events-ignore-"));
	const events = new WorkspaceEvents();
	try {
		const received: WorkspaceFileChange[] = [];
		events.subscribe("workspace", root, (change) => received.push(change));
		await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
		await writeFile(join(root, "node_modules", "pkg", "index.js"), "x");
		await new Promise((resolve) => setTimeout(resolve, 600));
		assert.deepEqual(received, []);
	} finally {
		events.closeAll();
		await rm(root, { recursive: true, force: true });
	}
});
