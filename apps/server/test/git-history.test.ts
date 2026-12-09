import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gitDiscard, gitLog, gitShow, gitTags } from "../src/workspaces/git-history.ts";

function git(root: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

async function repository(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "allweave-git-history-"));
	git(root, "init", "-b", "main");
	git(root, "config", "user.email", "test@example.com");
	git(root, "config", "user.name", "Test");
	await writeFile(join(root, "a.txt"), "one\n");
	git(root, "add", ".");
	git(root, "commit", "-m", "first commit");
	await writeFile(join(root, "a.txt"), "two\n");
	git(root, "add", ".");
	git(root, "commit", "-m", "second commit");
	git(root, "tag", "v1.0.0");
	return root;
}

test("lists commits newest first with parents and refs", async () => {
	const root = await repository();
	try {
		const page = await gitLog(root, { limit: 10 });
		assert.equal(page.commits.length, 2);
		assert.equal(page.hasMore, false);
		assert.equal(page.commits[0]?.subject, "second commit");
		assert.equal(page.commits[1]?.subject, "first commit");
		assert.equal(page.commits[0]?.parents.length, 1);
		assert.ok(
			page.commits[0]?.refs.some((ref) => ref.includes("v1.0.0")),
			"tags appear as refs on the commit",
		);

		const paged = await gitLog(root, { limit: 1 });
		assert.equal(paged.commits.length, 1);
		assert.equal(paged.hasMore, true);
		const second = await gitLog(root, { limit: 1, offset: 1 });
		assert.equal(second.commits[0]?.subject, "first commit");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("shows a commit with its body and per-file diff", async () => {
	const root = await repository();
	try {
		const head = git(root, "rev-parse", "HEAD").trim();
		const detail = await gitShow(root, head);
		assert.equal(detail.sha, head);
		assert.equal(detail.subject, "second commit");
		assert.equal(detail.files.length, 1);
		assert.equal(detail.files[0]?.path, "a.txt");
		assert.match(detail.files[0]?.diff ?? "", /-one/u);
		assert.match(detail.files[0]?.diff ?? "", /\+two/u);
		await assert.rejects(gitShow(root, "not-a-sha"), /Invalid commit id/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("lists tags", async () => {
	const root = await repository();
	try {
		assert.deepEqual(await gitTags(root), ["v1.0.0"]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("discards staged, tracked and untracked changes", async () => {
	const root = await repository();
	try {
		await writeFile(join(root, "a.txt"), "changed\n");
		git(root, "add", "a.txt");
		await gitDiscard(root, "a.txt", true);
		assert.match(git(root, "status", "--porcelain"), / M a\.txt/u, "staging was undone, content kept");

		await gitDiscard(root, "a.txt", false);
		assert.equal(await readFile(join(root, "a.txt"), "utf8"), "two\r\n", "tracked content restored");

		await writeFile(join(root, "new.txt"), "untracked\n");
		await gitDiscard(root, "new.txt", false);
		await assert.rejects(readFile(join(root, "new.txt")), /ENOENT/u);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
