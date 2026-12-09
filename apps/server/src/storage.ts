import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rm, statfs, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { StorageCategory, StorageSummary, StoredSession } from "../../shared/src/protocol.ts";
import type { AgentService } from "./agent.ts";
import { STAGED_RESTORE_DATABASE } from "./persistence/kernel-session-store.ts";

/** Copy a file or directory tree, ignoring symlinks. */
async function copyTree(source: string, target: string): Promise<void> {
	const entry = await lstat(source);
	if (entry.isSymbolicLink()) return;
	if (entry.isFile()) {
		await mkdir(resolve(target, ".."), { recursive: true });
		await copyFile(source, target);
		return;
	}
	if (!entry.isDirectory()) return;
	await mkdir(target, { recursive: true });
	for (const name of await readdir(source)) await copyTree(join(source, name), join(target, name));
}

function requireBackup(directory: string): void {
	if (!existsSync(join(directory, "manifest.json"))) throw new Error("备份不存在");
}

interface SessionStorage {
	sessionFiles(): Map<string, string>;
	compact(): void;
	backupDatabase?(destination: string): void;
}

export interface BackupEntry {
	name: string;
	createdAt: string;
	bytes: number;
}

export const BACKUP_VERSION = 1;
const BACKUP_DIRECTORY = "backups";

interface PathMeasure {
	bytes: number;
	files: number;
}

function inside(parent: string, child: string): boolean {
	const path = relative(parent, child);
	return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

async function measurePath(path: string): Promise<PathMeasure> {
	const entry = await lstat(path).catch((error: unknown) => {
		if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return undefined;
		throw error;
	});
	if (!entry || entry.isSymbolicLink()) return { bytes: 0, files: 0 };
	if (entry.isFile()) return { bytes: entry.size, files: 1 };
	if (!entry.isDirectory()) return { bytes: 0, files: 0 };
	let bytes = 0;
	let files = 0;
	for (const childName of await readdir(path)) {
		const child = await measurePath(join(path, childName));
		bytes += child.bytes;
		files += child.files;
	}
	return { bytes, files };
}

async function measureFiles(paths: string[]): Promise<PathMeasure> {
	const entries = await Promise.all(paths.map((path) => measurePath(path)));
	return entries.reduce((total, entry) => ({ bytes: total.bytes + entry.bytes, files: total.files + entry.files }), {
		bytes: 0,
		files: 0,
	});
}

export class StorageManager {
	private dataDirectory: string;
	private agentDirectory: string;
	private store: SessionStorage;
	private agents: AgentService;

	constructor(dataDirectory: string, agentDirectory: string, store: SessionStorage, agents: AgentService) {
		this.dataDirectory = resolve(dataDirectory);
		this.agentDirectory = resolve(agentDirectory);
		this.store = store;
		this.agents = agents;
	}

	async summary(): Promise<StorageSummary> {
		const sessionsDirectory = join(this.dataDirectory, "sessions");
		const databaseFiles = [
			"console.sqlite",
			"console.sqlite-wal",
			"console.sqlite-shm",
			"console.sqlite-journal",
		].map((name) => join(this.dataDirectory, name));
		const currentSessions = new Map(this.agents.list().map((session) => [session.id, session]));
		const sessionFiles = this.store.sessionFiles();
		const sessions = await Promise.all(
			[...currentSessions.values()].map(async (current): Promise<StoredSession> => {
				let bytes = 0;
				const transcript = sessionFiles.get(current.id);
				if (transcript) {
					const file = resolve(transcript);
					if (inside(resolve(sessionsDirectory), file)) {
						const fileStat = await lstat(file).catch(() => undefined);
						if (fileStat?.isFile() && !fileStat.isSymbolicLink()) bytes = fileStat.size;
					}
				}
				return {
					id: current.id,
					title: current.title,
					status: current.status,
					updatedAt: current.updatedAt,
					bytes,
				};
			}),
		);
		const agentRelative = relative(this.dataDirectory, this.agentDirectory);
		const managedNames = new Set([
			"sessions",
			...databaseFiles.map((path) => path.slice(this.dataDirectory.length + 1)),
		]);
		if (agentRelative && agentRelative !== ".." && !agentRelative.startsWith(`..${sep}`)) {
			managedNames.add(agentRelative.split(sep)[0]);
		}
		const otherPaths = (await readdir(this.dataDirectory, { withFileTypes: true }))
			.filter((entry) => !managedNames.has(entry.name))
			.map((entry) => join(this.dataDirectory, entry.name));
		const measures = await Promise.all([
			measurePath(sessionsDirectory),
			measurePath(this.agentDirectory),
			measureFiles(databaseFiles),
			measureFiles(otherPaths),
		]);
		const categories: StorageCategory[] = [
			{ id: "sessions", label: "会话记录", path: sessionsDirectory, ...measures[0] },
			{ id: "agent", label: "配置与插件", path: this.agentDirectory, ...measures[1] },
			{ id: "database", label: "工作台数据库", path: databaseFiles[0], ...measures[2] },
			{ id: "other", label: "其他运行文件", path: this.dataDirectory, ...measures[3] },
		];
		const diskStats = await statfs(this.dataDirectory).catch(() => undefined);
		const totalBytes = categories.reduce((total, category) => total + category.bytes, 0);
		return {
			categories,
			totalBytes,
			...(diskStats
				? {
						disk: {
							totalBytes: diskStats.blocks * diskStats.bsize,
							freeBytes: diskStats.bavail * diskStats.bsize,
						},
					}
				: {}),
			sessions: sessions.sort(
				(left, right) => right.bytes - left.bytes || right.updatedAt.localeCompare(left.updatedAt),
			),
		};
	}

	async compact(): Promise<StorageSummary> {
		this.store.compact();
		return this.summary();
	}

	/**
	 * Snapshot the managed state into backups/<name>. The database is copied
	 * with VACUUM INTO so a live WAL database yields a consistent file.
	 */
	async backup(name?: string): Promise<BackupEntry> {
		const createdAt = new Date().toISOString();
		const backupName = (name ?? createdAt.replace(/[:.]/gu, "-")).replace(/[^A-Za-z0-9._-]/gu, "-").slice(0, 80);
		if (!backupName) throw new Error("备份名称无效");
		const root = join(this.dataDirectory, BACKUP_DIRECTORY, backupName);
		if (existsSync(root)) throw new Error(`备份 ${backupName} 已存在`);
		await mkdir(root, { recursive: true });
		const database = join(this.dataDirectory, "console.sqlite");
		if (this.store.backupDatabase) this.store.backupDatabase(join(root, "console.sqlite"));
		else if (existsSync(database)) await copyFile(database, join(root, "console.sqlite"));
		for (const [source, target] of [
			[join(this.dataDirectory, "sessions"), join(root, "sessions")],
			[this.agentDirectory, join(root, "agent")],
			[join(this.dataDirectory, "plugin-data"), join(root, "plugin-data")],
			[join(this.dataDirectory, "plugins"), join(root, "plugins")],
			[join(this.dataDirectory, "browser-hosts.json"), join(root, "browser-hosts.json")],
		] as const) {
			if (existsSync(source)) await copyTree(source, target);
		}
		const manifest = { version: BACKUP_VERSION, name: backupName, createdAt };
		await writeFile(join(root, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
		const measured = await measurePath(root);
		return { name: backupName, createdAt, bytes: measured.bytes };
	}

	async backups(): Promise<BackupEntry[]> {
		const root = join(this.dataDirectory, BACKUP_DIRECTORY);
		const names = await readdir(root).catch(() => [] as string[]);
		const entries: BackupEntry[] = [];
		for (const name of names) {
			const directory = join(root, name);
			const manifest = await readFile(join(directory, "manifest.json"), "utf8").catch(() => undefined);
			if (!manifest) continue;
			const parsed = JSON.parse(manifest) as { createdAt?: unknown };
			const measured = await measurePath(directory);
			entries.push({
				name,
				createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
				bytes: measured.bytes,
			});
		}
		return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
	}

	async deleteBackup(name: string): Promise<void> {
		const directory = this.backupPath(name);
		await rm(directory, { recursive: true, force: true });
	}

	/**
	 * Restore a backup. Everything except the live database is replaced now; the
	 * database is staged and swapped in by the next start.
	 */
	async restore(name: string): Promise<{ restartRequired: true }> {
		const directory = this.backupPath(name);
		requireBackup(directory);
		const database = join(directory, "console.sqlite");
		if (existsSync(database)) await copyFile(database, join(this.dataDirectory, STAGED_RESTORE_DATABASE));
		for (const [source, target] of [
			[join(directory, "sessions"), join(this.dataDirectory, "sessions")],
			[join(directory, "agent"), this.agentDirectory],
			[join(directory, "plugin-data"), join(this.dataDirectory, "plugin-data")],
			[join(directory, "plugins"), join(this.dataDirectory, "plugins")],
			[join(directory, "browser-hosts.json"), join(this.dataDirectory, "browser-hosts.json")],
		] as const) {
			if (!existsSync(source)) continue;
			await rm(target, { recursive: true, force: true });
			await copyTree(source, target);
		}
		return { restartRequired: true };
	}

	private backupPath(name: string): string {
		if (!/^[A-Za-z0-9._-]{1,80}$/u.test(name) || name === "." || name === "..") throw new Error("备份名称无效");
		const root = resolve(this.dataDirectory, BACKUP_DIRECTORY);
		const directory = resolve(root, name);
		if (!inside(root, directory) || directory === root) throw new Error("备份名称无效");
		return directory;
	}
}
