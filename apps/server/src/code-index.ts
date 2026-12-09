import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { NativeTool, NativeToolResult } from "@allweave/kernel";

const IGNORED = new Set([
	".git",
	".allweave",
	".pi",
	"node_modules",
	"dist",
	"build",
	"out",
	".next",
	"target",
	"vendor",
	"coverage",
	".artifacts",
]);
const EXTENSIONS = new Set([
	"ts",
	"tsx",
	"js",
	"jsx",
	"mjs",
	"cjs",
	"json",
	"md",
	"css",
	"html",
	"py",
	"go",
	"rs",
	"java",
	"rb",
	"sh",
	"yml",
	"yaml",
	"toml",
	"nix",
]);
const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 20_000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS indexed_files (
	root TEXT NOT NULL,
	path TEXT NOT NULL,
	mtime REAL NOT NULL,
	size INTEGER NOT NULL,
	PRIMARY KEY (root, path)
);
CREATE VIRTUAL TABLE IF NOT EXISTS code_docs USING fts5(root UNINDEXED, path UNINDEXED, body);
`;

export interface IndexSummary {
	root: string;
	files: number;
	updated: number;
	removed: number;
}

export interface CodeHit {
	path: string;
	line: number;
	snippet: string;
}

function extension(path: string): string {
	const index = path.lastIndexOf(".");
	return index < 0 ? "" : path.slice(index + 1).toLowerCase();
}

/** Quotes user input so FTS5 treats it as literal terms instead of syntax. */
function ftsQuery(query: string): string {
	return query
		.split(/\s+/u)
		.filter((term) => term.length > 0)
		.map((term) => `"${term.replaceAll('"', '""')}"`)
		.join(" ");
}

/**
 * Full-text index over a workspace, stored in the data directory. It indexes
 * text files only and skips build output, so a search stays fast without a
 * separate process or dependency.
 */
export class CodeIndex {
	private readonly database: DatabaseSync;
	private readonly roots = new Map<string, number>();

	constructor(path: string) {
		this.database = new DatabaseSync(path);
		this.database.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
		this.database.exec(SCHEMA);
	}

	close(): void {
		this.database.close();
	}

	/** Refresh the index for a root; unchanged files are skipped by mtime and size. */
	async sync(root: string): Promise<IndexSummary> {
		const files: Array<{ path: string; mtime: number; size: number }> = [];
		await this.walk(root, "", files);
		const known = new Map(
			this.database
				.prepare("SELECT path, mtime, size FROM indexed_files WHERE root = ?")
				.all(root)
				.map((row) => [String(row.path), { mtime: Number(row.mtime), size: Number(row.size) }] as const),
		);
		let updated = 0;
		let removed = 0;
		const seen = new Set<string>();
		for (const file of files) {
			seen.add(file.path);
			const previous = known.get(file.path);
			if (previous && previous.mtime === file.mtime && previous.size === file.size) continue;
			let body: string;
			try {
				body = await readFile(join(root, file.path), "utf8");
			} catch {
				continue;
			}
			this.database.prepare("DELETE FROM code_docs WHERE root = ? AND path = ?").run(root, file.path);
			this.database.prepare("INSERT INTO code_docs (root, path, body) VALUES (?, ?, ?)").run(root, file.path, body);
			this.database
				.prepare(
					"INSERT INTO indexed_files (root, path, mtime, size) VALUES (?, ?, ?, ?) ON CONFLICT(root, path) DO UPDATE SET mtime=excluded.mtime, size=excluded.size",
				)
				.run(root, file.path, file.mtime, file.size);
			updated += 1;
		}
		for (const path of known.keys()) {
			if (seen.has(path)) continue;
			this.database.prepare("DELETE FROM code_docs WHERE root = ? AND path = ?").run(root, path);
			this.database.prepare("DELETE FROM indexed_files WHERE root = ? AND path = ?").run(root, path);
			removed += 1;
		}
		this.roots.set(root, Date.now());
		return { root, files: files.length, updated, removed };
	}

	/** Search indexed files; a stale index is refreshed before the query. */
	async search(root: string, query: string, limit = 20): Promise<CodeHit[]> {
		if (!this.roots.has(root)) await this.sync(root);
		const matches = ftsQuery(query);
		if (!matches) return [];
		const rows = this.database
			.prepare(
				"SELECT path, snippet(code_docs, 2, '<<', '>>', '…', 12) AS snippet FROM code_docs WHERE code_docs MATCH ? AND root = ? ORDER BY rank LIMIT ?",
			)
			.all(matches, root, Math.max(1, Math.min(limit, 50)));
		const hits: CodeHit[] = [];
		for (const row of rows) {
			const path = String(row.path);
			const snippet = String(row.snippet);
			hits.push({ path, line: await this.lineOf(root, path, query), snippet });
		}
		return hits;
	}

	private async lineOf(root: string, path: string, query: string): Promise<number> {
		try {
			const body = await readFile(join(root, path), "utf8");
			const term = query.split(/\s+/u)[0] ?? "";
			const index = body.toLowerCase().indexOf(term.toLowerCase());
			if (index < 0) return 1;
			return body.slice(0, index).split("\n").length;
		} catch {
			return 1;
		}
	}

	private async walk(
		root: string,
		directory: string,
		out: Array<{ path: string; mtime: number; size: number }>,
	): Promise<void> {
		if (out.length >= MAX_FILES) return;
		let entries: Dirent[];
		try {
			entries = await readdir(join(root, directory), { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= MAX_FILES) return;
			const absolute = join(root, directory, entry.name);
			if (entry.isSymbolicLink()) continue;
			if (entry.isDirectory()) {
				if (IGNORED.has(entry.name)) continue;
				await this.walk(root, relative(root, absolute), out);
				continue;
			}
			if (!entry.isFile() || !EXTENSIONS.has(extension(entry.name))) continue;
			const info = await stat(absolute).catch(() => undefined);
			if (!info || info.size === 0 || info.size > MAX_FILE_BYTES) continue;
			out.push({ path: relative(root, absolute).split(sep).join("/"), mtime: info.mtimeMs, size: info.size });
		}
	}
}

/** Last sync time per database and root; avoids re-walking on every search. */
const lastSync = new Map<string, number>();
const SYNC_INTERVAL_MS = 30_000;

/** Opens the index for one operation and closes it, so no file handle lingers. */
async function withIndex<T>(database: string, operation: (index: CodeIndex) => Promise<T>): Promise<T> {
	const index = new CodeIndex(database);
	try {
		return await operation(index);
	} finally {
		index.close();
	}
}

/** Agent-facing search over the index. */
export function createCodeSearchTool(options: { root: string; database: string }): NativeTool {
	return {
		name: "search_code",
		description:
			"Search the workspace code and text files. Returns file path, line and a short snippet for each hit.",
		parameters: {
			type: "object",
			properties: {
				query: { type: "string", description: "Words to look for" },
				limit: { type: "number", description: "Maximum hits (default 20)" },
			},
			required: ["query"],
			additionalProperties: false,
		},
		readOnly: true,
		execute: async (input): Promise<NativeToolResult> => {
			const query = typeof input.query === "string" ? input.query.trim() : "";
			if (!query) return { content: "query is required", isError: true };
			const limit = typeof input.limit === "number" ? input.limit : 20;
			const syncKey = `${options.database}\0${options.root}`;
			const stale = Date.now() - (lastSync.get(syncKey) ?? 0) > SYNC_INTERVAL_MS;
			const hits = await withIndex(options.database, async (index) => {
				if (stale) {
					await index.sync(options.root);
					lastSync.set(syncKey, Date.now());
				}
				return index.search(options.root, query, limit);
			});
			if (hits.length === 0) return { content: `没有找到匹配 ${query} 的内容` };
			return {
				content: hits.map((hit) => `${hit.path}:${hit.line}\n    ${hit.snippet.replaceAll("\n", " ")}`).join("\n"),
			};
		},
	};
}
