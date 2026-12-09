import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { readMcpServersFile } from "@allweave/kernel-adapters";
import { HttpError } from "./security.ts";

export interface ProjectMcpServerView {
	name: string;
	transport: "stdio" | "http";
	/** Command line for stdio servers, URL for HTTP servers. */
	target: string;
	args?: string[];
	/** Environment variable names only; values may hold secrets. */
	envKeys: string[];
	auth?: "bearer" | "oauth";
}

export interface ProjectMcpTrustStatus {
	/** Absolute project path. */
	path: string;
	/** Whether the workspace has a project-level MCP file. */
	configured: boolean;
	/** Hash of the current configuration. */
	hash?: string;
	/** Whether the stored trust record matches the current hash. */
	trusted: boolean;
	trustedAt?: string;
	servers: ProjectMcpServerView[];
	diagnostics: string[];
}

interface TrustRecord {
	path: string;
	hash: string;
	trustedAt: string;
}

interface TrustFile {
	version: 1;
	projects: TrustRecord[];
}

/** Stable JSON so key order in the config file does not change the hash. */
function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (typeof value === "object" && value !== null) {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, entry]) => entry !== undefined)
			.sort(([left], [right]) => left.localeCompare(right));
		return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
	}
	return JSON.stringify(value);
}

function key(path: string): string {
	const absolute = resolve(path);
	// Windows paths are case-insensitive, so one workspace never produces two keys.
	return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

export function projectMcpPath(cwd: string): string {
	return join(resolve(cwd), ".allweave", "mcp.json");
}

export function hashMcpServers(servers: Record<string, unknown>): string {
	return createHash("sha256").update(canonical(servers)).digest("hex");
}

/**
 * Project-level MCP config can launch arbitrary commands, so it stays inactive
 * until the user trusts the exact configuration. Editing the file changes the
 * hash and requires a new confirmation.
 */
export class McpTrustStore {
	private readonly file: string;

	constructor(directory: string) {
		this.file = join(directory, "mcp-trust.json");
	}

	async status(cwd: string): Promise<ProjectMcpTrustStatus> {
		const path = resolve(cwd);
		if (!existsSync(projectMcpPath(path))) {
			return { path, configured: false, trusted: false, servers: [], diagnostics: [] };
		}
		const { servers, diagnostics } = readMcpServersFile(projectMcpPath(path));
		const hash = hashMcpServers(servers);
		const record = (await this.read()).projects.find((entry) => entry.path === key(path));
		return {
			path,
			configured: true,
			hash,
			trusted: record?.hash === hash,
			...(record?.hash === hash ? { trustedAt: record.trustedAt } : {}),
			servers: Object.entries(servers)
				.map(([name, config]) => this.view(name, config))
				.sort((left, right) => left.name.localeCompare(right.name)),
			diagnostics,
		};
	}

	async trust(cwd: string): Promise<ProjectMcpTrustStatus> {
		const current = await this.status(cwd);
		if (!current.configured || !current.hash) throw new HttpError(404, "此工作区没有项目级 MCP 配置");
		if (current.servers.length === 0) throw new HttpError(400, "项目级 MCP 配置中没有可用的 server");
		await this.mutate((file) => {
			const path = key(current.path);
			const record: TrustRecord = {
				path,
				hash: current.hash!,
				trustedAt: new Date().toISOString(),
			};
			const index = file.projects.findIndex((entry) => entry.path === path);
			if (index === -1) file.projects.push(record);
			else file.projects[index] = record;
		});
		return this.status(cwd);
	}

	async revoke(cwd: string): Promise<ProjectMcpTrustStatus> {
		const path = key(cwd);
		await this.mutate((file) => {
			file.projects = file.projects.filter((entry) => entry.path !== path);
		});
		return this.status(cwd);
	}

	/** True when the project config is present and matches the trusted hash. */
	async isTrusted(cwd: string): Promise<boolean> {
		const current = await this.status(cwd);
		return current.configured && current.trusted;
	}

	/** Synchronous variant for the runtime, which checks trust per model request. */
	isTrustedSync(cwd: string): boolean {
		if (!existsSync(projectMcpPath(cwd))) return false;
		const { servers } = readMcpServersFile(projectMcpPath(cwd));
		if (Object.keys(servers).length === 0) return false;
		const record = this.readSync().projects.find((entry) => entry.path === key(cwd));
		return record?.hash === hashMcpServers(servers);
	}

	private readSync(): TrustFile {
		try {
			const parsed = JSON.parse(readFileSync(this.file, "utf8")) as TrustFile;
			if (parsed.version !== 1 || !Array.isArray(parsed.projects)) return { version: 1, projects: [] };
			return {
				version: 1,
				projects: parsed.projects.filter(
					(entry): entry is TrustRecord =>
						typeof entry?.path === "string" &&
						typeof entry.hash === "string" &&
						typeof entry.trustedAt === "string",
				),
			};
		} catch {
			return { version: 1, projects: [] };
		}
	}

	private view(name: string, config: Record<string, unknown>): ProjectMcpServerView {
		const env = typeof config.env === "object" && config.env !== null ? Object.keys(config.env) : [];
		const auth = typeof config.auth === "object" && config.auth !== null ? (config.auth as { type?: unknown }) : {};
		const url = typeof config.url === "string" ? config.url : undefined;
		const command = typeof config.command === "string" ? config.command : "";
		const args = Array.isArray(config.args)
			? config.args.filter((arg): arg is string => typeof arg === "string")
			: [];
		return {
			name,
			transport: url ? "http" : "stdio",
			target: url ?? command,
			...(args.length ? { args } : {}),
			envKeys: env,
			...(auth.type === "bearer" || auth.type === "oauth" ? { auth: auth.type } : {}),
		};
	}

	private async read(): Promise<TrustFile> {
		const content = await readFile(this.file, "utf8").catch(() => "");
		if (!content.trim()) return { version: 1, projects: [] };
		try {
			const parsed = JSON.parse(content) as TrustFile;
			if (parsed.version !== 1 || !Array.isArray(parsed.projects)) return { version: 1, projects: [] };
			return {
				version: 1,
				projects: parsed.projects.filter(
					(entry): entry is TrustRecord =>
						typeof entry?.path === "string" &&
						typeof entry.hash === "string" &&
						typeof entry.trustedAt === "string",
				),
			};
		} catch {
			return { version: 1, projects: [] };
		}
	}

	private async mutate(change: (file: TrustFile) => void): Promise<void> {
		const file = await this.read();
		change(file);
		await mkdir(dirname(this.file), { recursive: true });
		const temporary = `${this.file}.${process.pid}.tmp`;
		await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		await rename(temporary, this.file);
	}
}
