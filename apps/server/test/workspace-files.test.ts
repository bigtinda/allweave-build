import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpError } from "../src/security.ts";
import { WorkspaceAccess } from "../src/workspaces/workspace-access.ts";

function accessFor(root: string, id = "workspace"): WorkspaceAccess {
	return new WorkspaceAccess({
		store: {
			workspaces: () => [{ id, path: root, name: "w", kind: "local", createdAt: new Date().toISOString() }],
			getWorkspace: (value: string) =>
				value === id
					? { id, path: root, name: "w", kind: "local", createdAt: new Date().toISOString() }
					: undefined,
		} as never,
		roots: () => [root],
	});
}

async function workspace(): Promise<string> {
	return mkdtemp(join(tmpdir(), "allweave-files-"));
}

test("creates directories, renames and removes entries", async () => {
	const root = await workspace();
	try {
		const files = accessFor(root).files({ id: "workspace", path: root, name: "w" } as never);
		const directory = await files.mkdir("src/nested");
		assert.equal(directory.directory, true);
		assert.equal(directory.path, "src/nested");

		await writeFile(join(root, "src", "a.ts"), "export const a = 1;\n");
		const renamed = await files.rename("src/a.ts", "src/b.ts");
		assert.equal(renamed.path, "src/b.ts");
		assert.equal(await readFile(join(root, "src", "b.ts"), "utf8"), "export const a = 1;\n");

		await assert.rejects(
			() => files.rename("src/b.ts", "src/nested"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 409,
		);

		await files.remove("src/b.ts", false);
		await assert.rejects(
			() => files.remove("src", false),
			(error: unknown) => error instanceof HttpError && error.statusCode === 409,
		);
		await files.remove("src", true);
		await assert.rejects(readFile(join(root, "src", "b.ts")), /ENOENT/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("uploads files and refuses silent overwrites", async () => {
	const root = await workspace();
	try {
		const files = accessFor(root).files({ id: "workspace", path: root, name: "w" } as never);
		const uploaded = await files.upload("docs/readme.md", Buffer.from("hello"), false);
		assert.equal(uploaded.path, "docs/readme.md");
		assert.equal(await readFile(join(root, "docs", "readme.md"), "utf8"), "hello");

		await assert.rejects(
			() => files.upload("docs/readme.md", Buffer.from("again"), false),
			(error: unknown) => error instanceof HttpError && error.statusCode === 409,
		);
		await files.upload("docs/readme.md", Buffer.from("again"), true);
		assert.equal(await readFile(join(root, "docs", "readme.md"), "utf8"), "again");

		await assert.rejects(
			() => files.upload("big.bin", Buffer.alloc(20 * 1024 * 1024 + 1), true),
			(error: unknown) => error instanceof HttpError && error.statusCode === 413,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("searches file names and contents, skipping ignored folders", async () => {
	const root = await workspace();
	try {
		const files = accessFor(root).files({ id: "workspace", path: root, name: "w" } as never);
		await files.upload("src/sidebar.tsx", Buffer.from("export function SidebarPanel() {}\n"), false);
		await files.upload("src/other.ts", Buffer.from("export const value = 1;\n"), false);
		await files.upload("node_modules/pkg/sidebar.js", Buffer.from("sidebar\n"), false);
		await files.upload("docs/notes.md", Buffer.from("the sidebar redesign plan\n"), false);

		const byName = await files.search("sidebar", "name", 20);
		assert.deepEqual(byName.map((entry) => entry.path).sort(), ["src/sidebar.tsx"]);

		const byContent = await files.search("SidebarPanel", "content", 20);
		assert.deepEqual(
			byContent.map((entry) => entry.path),
			["src/sidebar.tsx"],
		);

		assert.deepEqual(await files.search("   ", "name", 20), []);
		assert.equal((await files.search("src", "name", 1)).length, 1, "the limit is honoured");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("pages through a large file on line boundaries", async () => {
	const root = await workspace();
	try {
		const files = accessFor(root).files({ id: "workspace", path: root, name: "w" } as never);
		const lines = Array.from({ length: 4_000 }, (_, index) => `line ${index} ${"x".repeat(40)}`).join("\n");
		await writeFile(join(root, "big.txt"), `${lines}\n`);

		let offset = 0;
		let content = "";
		for (let page = 0; page < 100; page += 1) {
			const chunk = await files.readPage("big.txt", offset, 4096);
			content += chunk.content;
			assert.equal(chunk.content.endsWith("\n") || chunk.done, true, "pages end on a line boundary");
			offset = chunk.nextOffset;
			if (chunk.done) break;
		}
		assert.equal(content, `${lines}\n`);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("path guards still reject traversal and private paths", async () => {
	const root = await workspace();
	try {
		const files = accessFor(root).files({ id: "workspace", path: root, name: "w" } as never);
		await assert.rejects(
			() => files.mkdir("../escape"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 403,
		);
		await assert.rejects(
			() => files.mkdir(".allweave/secrets"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 403,
		);
		await assert.rejects(
			() => files.remove("..", true),
			(error: unknown) => error instanceof HttpError && error.statusCode === 403,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
