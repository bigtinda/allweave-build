import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CodeIndex, createCodeSearchTool } from "../src/code-index.ts";

async function workspace(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "allweave-code-index-"));
	await mkdir(join(root, "src"), { recursive: true });
	await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
	await writeFile(
		join(root, "src", "app.ts"),
		"export function greet(name: string) {\n\treturn `hello \u0024{name}`;\n}\n",
	);
	await writeFile(join(root, "README.md"), "# Project\n\nThe greet helper renders a greeting.\n");
	await writeFile(join(root, "node_modules", "pkg", "index.js"), "export const greet = 'ignored';\n");
	await writeFile(join(root, "image.bin"), "binary-ish");
	return root;
}

test("indexes text files and skips build output and unknown extensions", async () => {
	const root = await workspace();
	const database = join(root, "..", `code-${Date.now()}.sqlite`);
	const index = new CodeIndex(database);
	try {
		const summary = await index.sync(root);
		assert.equal(summary.files, 2, "app.ts and README.md only");
		assert.equal(summary.updated, 2);

		const again = await index.sync(root);
		assert.equal(again.updated, 0, "unchanged files are skipped");

		const hits = await index.search(root, "greet");
		assert.ok(hits.length >= 2);
		assert.ok(hits.some((hit) => hit.path === "src/app.ts"));
		assert.ok(
			hits.every((hit) => !hit.path.startsWith("node_modules")),
			"ignored folders are not indexed",
		);
	} finally {
		index.close();
		await rm(root, { recursive: true, force: true });
		await rm(database, { force: true });
	}
});

test("picks up edits and removals on the next sync", async () => {
	const root = await workspace();
	const database = join(root, "..", `code-${Date.now()}.sqlite`);
	const index = new CodeIndex(database);
	try {
		await index.sync(root);
		await writeFile(join(root, "README.md"), "# Project\n\nA totally different sentence about widgets.\n");
		await rm(join(root, "src", "app.ts"));

		const summary = await index.sync(root);
		assert.equal(summary.updated, 1);
		assert.equal(summary.removed, 1);

		assert.deepEqual(await index.search(root, "widgets").then((hits) => hits.map((hit) => hit.path)), ["README.md"]);
		assert.deepEqual(await index.search(root, "greet"), [], "removed files disappear from the index");
	} finally {
		index.close();
		await rm(root, { recursive: true, force: true });
		await rm(database, { force: true });
	}
});

test("reports a line number and snippet for each hit", async () => {
	const root = await workspace();
	const database = join(root, "..", `code-${Date.now()}.sqlite`);
	const index = new CodeIndex(database);
	try {
		await index.sync(root);
		const hits = await index.search(root, "greeting");
		const readme = hits.find((hit) => hit.path === "README.md");
		assert.ok(readme);
		assert.equal(readme.line, 3);
		assert.match(readme.snippet, /greeting/u);
	} finally {
		index.close();
		await rm(root, { recursive: true, force: true });
		await rm(database, { force: true });
	}
});

test("the search tool formats hits and rejects empty queries", async () => {
	const root = await workspace();
	const database = join(root, "..", `code-${Date.now()}.sqlite`);
	try {
		const tool = createCodeSearchTool({ root, database });
		assert.equal(tool.readOnly, true);
		const result = await tool.execute({ query: "greet", limit: 5 }, {} as never);
		assert.equal(result.isError, undefined);
		assert.match(result.content, /src\/app\.ts:1/u);

		const empty = await tool.execute({ query: "   " }, {} as never);
		assert.equal(empty.isError, true);

		const none = await tool.execute({ query: "zzz-not-present" }, {} as never);
		assert.match(none.content, /没有找到/u);
	} finally {
		await rm(root, { recursive: true, force: true });
		await rm(database, { force: true });
		await rm(`${database}-wal`, { force: true });
		await rm(`${database}-shm`, { force: true });
	}
});
