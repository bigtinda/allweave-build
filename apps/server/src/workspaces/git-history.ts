import { rm } from "node:fs/promises";
import { type GitOperations, localGitOperations } from "../git.ts";

export interface GitCommitSummary {
	sha: string;
	parents: string[];
	refs: string[];
	author: string;
	authorTime: string;
	subject: string;
}

export interface GitCommitDetail extends GitCommitSummary {
	body: string;
	files: Array<{ path: string; status: string; diff: string }>;
}

const FIELD = "%H%x00%P%x00%D%x00%an%x00%aI%x00%s";

function summary(line: string): GitCommitSummary {
	const [sha = "", parents = "", refs = "", author = "", authorTime = "", subject = ""] = line.split("\0");
	return {
		sha,
		parents: parents.split(" ").filter(Boolean),
		refs: refs
			.split(", ")
			.map((ref) => ref.trim())
			.filter(Boolean),
		author,
		authorTime,
		subject,
	};
}

/** Newest-first commit summaries for the graph, optionally for one branch. */
export async function gitLog(
	root: string,
	options: { limit?: number; offset?: number; branch?: string },
	operations: GitOperations = localGitOperations,
): Promise<{ commits: GitCommitSummary[]; hasMore: boolean }> {
	const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
	const offset = Math.max(0, options.offset ?? 0);
	const args = ["log", `--format=${FIELD}`, `--max-count=${limit + 1}`, `--skip=${offset}`];
	if (options.branch) args.push(options.branch);
	const output = await operations.run(root, args).catch(() => "");
	const lines = output.split("\n").filter((line) => line.trim());
	const commits = lines.slice(0, limit).map(summary);
	return { commits, hasMore: lines.length > limit };
}

/** One commit with its metadata, body and per-file diff (bounded). */
export async function gitShow(
	root: string,
	sha: string,
	operations: GitOperations = localGitOperations,
): Promise<GitCommitDetail> {
	if (!/^[0-9a-f]{4,40}$/iu.test(sha)) throw new Error("Invalid commit id");
	const meta = await operations.run(root, ["show", "-s", `--format=${FIELD}%x00%b`, sha]);
	const parsed = summary(meta.split("\n")[0] ?? "");
	const body = meta.split("\0").slice(6).join("\0").trim();
	const names = await operations.run(root, ["show", "--name-status", "--format=", sha]).catch(() => "");
	const files: Array<{ path: string; status: string; diff: string }> = [];
	for (const line of names
		.split("\n")
		.filter((entry) => entry.trim())
		.slice(0, 20)) {
		const [status = "", ...rest] = line.split("\t");
		const path = rest.at(-1)?.trim() ?? "";
		if (!path) continue;
		const diff = await operations
			.run(root, ["show", sha, "--", path])
			.then((value) => value.slice(0, 20_000))
			.catch(() => "");
		files.push({ path, status: status.slice(0, 1), diff });
	}
	return { ...parsed, body, files };
}

/** Tag names, annotated and lightweight alike. */
export async function gitTags(root: string, operations: GitOperations = localGitOperations): Promise<string[]> {
	const output = await operations.run(root, ["tag", "--list"]).catch(() => "");
	return output.split(/\r?\n/u).filter(Boolean).sort();
}

/**
 * Discards a file change: staged changes go back to the working tree, tracked
 * changes are restored from HEAD, and untracked files are deleted.
 */
export async function gitDiscard(
	root: string,
	path: string,
	staged: boolean,
	operations: GitOperations = localGitOperations,
): Promise<void> {
	if (!path || path.includes("..")) throw new Error("Invalid path");
	if (staged) {
		await operations.run(root, ["restore", "--staged", "--", path]);
		return;
	}
	const tracked = await operations
		.run(root, ["ls-files", "--error-unmatch", "--", path])
		.then(() => true)
		.catch(() => false);
	if (tracked) {
		await operations.run(root, ["restore", "--", path]);
		return;
	}
	await rm(operations.paths.join(root, path), { force: true });
}
