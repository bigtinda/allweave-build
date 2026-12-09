import { createHash } from "node:crypto";
import {
	access,
	lstat,
	mkdir,
	open as openFile,
	readdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { basename, dirname, join, type PlatformPath, posix, win32 } from "node:path";
import { withPathMutation } from "@allweave/kernel";
import type { FileContent, FileEntry, Workspace } from "../../../shared/src/protocol.ts";
import { type GitOperations, gitRoot, localGitOperations } from "../git.ts";
import { contained, HttpError, workspacePath } from "../security.ts";
import { officePreview } from "./office-preview.ts";

const maxEditableFileBytes = 1024 * 1024;
const maxLargeFilePreviewBytes = 256 * 1024;
const hiddenFileNames = new Set(["node_modules", ".git", ".pi", ".allweave", ".attachments", ".env"]);

/** API-level file operations for one workspace. Paths are workspace-relative. */
export interface WorkspaceFiles {
	list(path: string): Promise<FileEntry[]>;
	read(path: string, allowLargePreview?: boolean): Promise<FileContent>;
	readImage(path: string): Promise<{ base64: string; mime: string }>;
	readDocument(path: string): Promise<{ base64: string }>;
	write(path: string, content: string, revision: string): Promise<FileContent>;
	/** Create a directory, including missing parents. */
	mkdir(path: string): Promise<FileEntry>;
	/** Move or rename an entry inside the workspace. */
	rename(path: string, to: string): Promise<FileEntry>;
	/** Delete a file, or a directory when `recursive` is set. */
	remove(path: string, recursive: boolean): Promise<void>;
	/** Write an uploaded file; refuses to overwrite unless `overwrite` is set. */
	upload(path: string, data: Buffer, overwrite: boolean): Promise<FileEntry>;
	/** Search by file name or indexed content. */
	search(query: string, mode: "name" | "content", limit: number): Promise<FileEntry[]>;
	/** Read one byte-aligned page of a large text file, split on a line boundary. */
	readPage(
		path: string,
		offset: number,
		limit?: number,
	): Promise<{ content: string; nextOffset: number; done: boolean; size: number }>;
}

/** An authorized host path resolved from a workspace-relative or tool-relative input. */
export interface WorkspaceToolPath {
	/** Host-absolute path. */
	path: string;
	/** Path relative to the workspace root, using the host separator. */
	relative: string;
	/** Key for path mutation serialization. */
	mutationKey: string;
	paths: PlatformPath;
}

/** File operations used by host tools. Inputs keep the existing tool-relative semantics. */
export interface WorkspaceTools {
	check(path: string, allowMissing?: boolean, signal?: AbortSignal): Promise<WorkspaceToolPath>;
	readBuffer(path: string, signal?: AbortSignal): Promise<Buffer>;
	access(path: string, signal?: AbortSignal): Promise<void>;
	write(path: string, content: string, signal?: AbortSignal): Promise<void>;
	mkdir(path: string, signal?: AbortSignal): Promise<void>;
	imageMimeType(path: string, signal?: AbortSignal): Promise<string | undefined>;
}

export interface WorkspaceAccessOptions {
	store: WorkspaceStore;
	roots?: () => string[];
	pluginWorkspace?: () => Workspace | undefined;
}

/** The storage operations the workspace lookup needs. */
export interface WorkspaceStore {
	workspaces(): Workspace[];
}

async function readLocalContent(root: string, path: string, allowLargePreview = false): Promise<FileContent> {
	const target = await workspacePath(root, path);
	const stats = await stat(target);
	if (!stats.isFile() || (stats.size > maxEditableFileBytes && !allowLargePreview))
		throw new HttpError(413, "Only text files up to 1 MB can be edited");
	const truncated = stats.size > maxEditableFileBytes;
	let buffer: Buffer;
	if (truncated) {
		const handle = await openFile(target, "r");
		try {
			const preview = Buffer.alloc(maxLargeFilePreviewBytes);
			const { bytesRead } = await handle.read(preview, 0, preview.length, 0);
			buffer = preview.subarray(0, bytesRead);
		} finally {
			await handle.close();
		}
	} else buffer = await readFile(target);
	if (buffer.includes(0)) throw new HttpError(415, "Binary file preview is not supported");
	const content = new TextDecoder("utf-8").decode(buffer, { stream: truncated });
	return {
		path,
		content,
		revision: createHash("sha256").update(buffer).digest("hex"),
		...(truncated ? { truncated: true } : {}),
	};
}

export async function detectImageMimeType(file: string | Buffer): Promise<string | undefined> {
	const content = typeof file === "string" ? await readFile(file).catch(() => undefined) : file;
	if (!content) return undefined;
	if (
		content.length >= 8 &&
		content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
	)
		return "image/png";
	if (content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) return "image/jpeg";
	if (content.length >= 6 && content.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
	if (
		content.length >= 12 &&
		content.subarray(0, 4).toString("ascii") === "RIFF" &&
		content.subarray(8, 12).toString("ascii") === "WEBP"
	)
		return "image/webp";
	if (content.length >= 2 && content.subarray(0, 2).toString("ascii") === "BM") return "image/bmp";
	return undefined;
}

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const SEARCH_IGNORED = new Set(["node_modules", ".git", ".allweave", ".pi", "dist", "build", "coverage", ".artifacts"]);

async function pathExists(path: string): Promise<boolean> {
	return lstat(path).then(
		() => true,
		() => false,
	);
}

async function localEntry(_root: string, relativePath: string, absolute: string): Promise<FileEntry> {
	const info = await lstat(absolute);
	return {
		name: basename(absolute),
		path: relativePath.replaceAll("\\", "/"),
		directory: info.isDirectory(),
		size: info.size,
		modifiedAt: info.mtime.toISOString(),
	};
}

/** Depth-limited walk used by the file search; `visit` returns false to stop. */
async function walkLocal(
	root: string,
	directory: string,
	visit: (path: string, absolute: string, isDirectory: boolean, size: number, modifiedAt: string) => Promise<boolean>,
): Promise<boolean> {
	const absolute = join(root, directory);
	const entries = await readdir(absolute, { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		const protectedName = process.platform === "win32" ? entry.name.toLowerCase() : entry.name;
		if (entry.isSymbolicLink() || hiddenFileNames.has(protectedName) || protectedName.startsWith(".env.")) continue;
		const child = join(root, directory, entry.name);
		const relativePath = (directory ? `${directory}/` : "") + entry.name;
		const info = await lstat(child).catch(() => undefined);
		if (!info) continue;
		if (info.isDirectory()) {
			if (SEARCH_IGNORED.has(protectedName)) continue;
			if (!(await visit(relativePath, child, true, info.size, info.mtime.toISOString()))) return false;
			if (!(await walkLocal(root, relativePath, visit))) return false;
			continue;
		}
		if (!info.isFile()) continue;
		if (!(await visit(relativePath, child, false, info.size, info.mtime.toISOString()))) return false;
	}
	return true;
}

function localFiles(workspace: Workspace): WorkspaceFiles {
	const root = workspace.path;
	return {
		async list(path) {
			const target = await workspacePath(root, path);
			const entries = await readdir(target, { withFileTypes: true });
			const files: FileEntry[] = [];
			for (const entry of entries) {
				const protectedName = process.platform === "win32" ? entry.name.toLowerCase() : entry.name;
				if (entry.isSymbolicLink() || hiddenFileNames.has(protectedName) || protectedName.startsWith(".env."))
					continue;
				const child = join(target, entry.name);
				const stats = await lstat(child);
				files.push({
					name: entry.name,
					path: path === "." ? entry.name : `${path}/${entry.name}`,
					directory: stats.isDirectory(),
					size: stats.size,
					modifiedAt: stats.mtime.toISOString(),
				});
			}
			return files.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
		},
		read: (path, allowLargePreview) => readLocalContent(root, path, allowLargePreview),
		async readDocument(path) {
			const target = await workspacePath(root, path);
			const info = await stat(target);
			if (!info.isFile() || info.size > 20 * 1024 * 1024) throw new HttpError(413, "文档必须小于 20 MB");
			return officePreview(await readFile(target), path);
		},
		async readImage(path) {
			const target = await workspacePath(root, path);
			const info = await stat(target);
			if (!info.isFile() || info.size > 10 * 1024 * 1024) throw new HttpError(413, "图片必须小于 10 MB");
			const mime = await detectImageMimeType(target);
			if (!mime) throw new HttpError(415, "不支持此图片格式");
			return { base64: (await readFile(target)).toString("base64"), mime };
		},
		async write(path, content, revision) {
			const target = await workspacePath(root, path);
			return withPathMutation(target, async () => {
				const current = await readLocalContent(root, path);
				if (current.revision !== revision)
					throw new HttpError(409, "The file changed on disk. Reload before saving.");
				await writeFile(await workspacePath(root, path), content, "utf8");
				return readLocalContent(root, path);
			});
		},
		async mkdir(path) {
			const target = await workspacePath(root, path, true);
			await mkdir(target, { recursive: true });
			return localEntry(root, path, target);
		},
		async rename(path, to) {
			const source = await workspacePath(root, path);
			const target = await workspacePath(root, to, true);
			if (source === target) throw new HttpError(400, "目标路径与原路径相同");
			if (await pathExists(target)) throw new HttpError(409, "目标路径已存在");
			await mkdir(dirname(target), { recursive: true });
			await rename(source, target);
			return localEntry(root, to, target);
		},
		async remove(path, recursive) {
			const target = await workspacePath(root, path);
			if (target === (await workspacePath(root, "."))) throw new HttpError(403, "不能删除工作区根目录");
			const info = await lstat(target);
			if (info.isDirectory() && !recursive) throw new HttpError(409, "删除目录需要显式确认递归删除");
			await rm(target, { recursive, force: false });
		},
		async upload(path, data, overwrite) {
			if (data.length > MAX_UPLOAD_BYTES) throw new HttpError(413, "上传文件必须小于 20 MB");
			const target = await workspacePath(root, path, true);
			if (!overwrite && (await pathExists(target))) throw new HttpError(409, "目标文件已存在");
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, data);
			return localEntry(root, path, target);
		},
		async search(query, mode, limit) {
			const term = query.trim();
			if (!term) return [];
			const found: FileEntry[] = [];
			const needle = term.toLowerCase();
			await walkLocal(root, "", async (relativePath, absolute, directory, size, modifiedAt) => {
				if (found.length >= limit) return false;
				if (mode === "name") {
					if (relativePath.toLowerCase().includes(needle)) {
						found.push({ name: basename(absolute), path: relativePath, directory, size, modifiedAt });
					}
					return true;
				}
				if (directory || size > MAX_SEARCH_FILE_BYTES) return true;
				const text = await readFile(absolute, "utf8").catch(() => "");
				if (text?.toLowerCase().includes(needle)) {
					found.push({ name: basename(absolute), path: relativePath, directory: false, size, modifiedAt });
				}
				return true;
			});
			return found;
		},
		async readPage(path, offset, limit = 64 * 1024) {
			const target = await workspacePath(root, path);
			const info = await stat(target);
			if (!info.isFile()) throw new HttpError(400, "只能分页读取文件");
			if (info.size > 64 * 1024 * 1024) throw new HttpError(413, "文件过大，无法分页预览");
			const start = Math.max(0, Math.min(offset, info.size));
			const handle = await openFile(target, "r");
			try {
				const buffer = Buffer.alloc(Math.min(limit + 8 * 1024, Math.max(1, info.size - start)));
				const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
				let slice = buffer.subarray(0, bytesRead);
				// Cut on a line boundary so a page never ends inside a line or a UTF-8 character.
				const newline = slice.lastIndexOf(10);
				if (start + bytesRead < info.size && newline >= 0) slice = slice.subarray(0, newline + 1);
				const content = slice.toString("utf8");
				const nextOffset = start + Buffer.byteLength(content);
				return { content, nextOffset, done: nextOffset >= info.size, size: info.size };
			} finally {
				await handle.close();
			}
		},
	};
}

function localTools(workspace: Workspace, cwd: string): WorkspaceTools {
	const paths = process.platform === "win32" ? win32 : posix;
	return {
		async check(path, allowMissing = false) {
			const target = await workspacePath(cwd, path, allowMissing);
			return {
				path: target,
				relative: paths.relative(workspace.path, target),
				mutationKey: target,
				paths,
			};
		},
		readBuffer: async (path) => readFile(await workspacePath(cwd, path)),
		access: async (path) => {
			await access(await workspacePath(cwd, path));
		},
		write: async (path, content) => {
			await writeFile(await workspacePath(cwd, path, true), content, "utf8");
		},
		mkdir: async (path) => {
			await mkdir(await workspacePath(cwd, path, true), { recursive: true });
		},
		imageMimeType: async (path) => (await detectImageMimeType(await workspacePath(cwd, path))) ?? undefined,
	};
}

export class WorkspaceAccess {
	private store: WorkspaceStore;
	private roots: () => string[];
	private pluginWorkspace: () => Workspace | undefined;

	constructor(options: WorkspaceAccessOptions) {
		this.store = options.store;
		this.roots = options.roots ?? (() => []);
		this.pluginWorkspace = options.pluginWorkspace ?? (() => undefined);
	}

	list(): Workspace[] {
		return this.store.workspaces();
	}

	/** Authorized workspace lookup shared by HTTP routes and agent tools. */
	get(id: string): Workspace {
		const workspace = this.store.workspaces().find((item) => item.id === id);
		const plugin = this.pluginWorkspace();
		const roots = this.roots();
		if (
			!workspace ||
			(!roots.some((root) => contained(root, workspace.path)) &&
				!(
					workspace.kind === "plugin-development" &&
					workspace.id === plugin?.id &&
					workspace.path === plugin?.path
				))
		)
			throw new HttpError(404, "Authorized workspace not found");
		return workspace;
	}

	files(workspace: Workspace): WorkspaceFiles {
		return localFiles(workspace);
	}

	tools(workspace: Workspace, cwd: string): WorkspaceTools {
		return localTools(workspace, cwd);
	}

	async git(workspace: Workspace): Promise<{ root: string; operations: GitOperations }> {
		const operations = localGitOperations;
		return { root: await gitRoot(workspace.path, operations), operations };
	}

	async prepareMcpConfigs(_workspace: Workspace, _directory: string): Promise<void> {}
}
