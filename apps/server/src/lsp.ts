import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	createMessageConnection,
	type MessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
} from "vscode-languageserver-protocol/node";

export interface LspServerConfig {
	command: string;
	args?: string[];
	/** File extensions this server handles, for example [".ts", ".tsx"]. */
	extensions: string[];
}

export interface LspConfig {
	servers: Record<string, LspServerConfig>;
}

export interface FileDiagnostic {
	line: number;
	character: number;
	severity: "error" | "warning" | "info" | "hint";
	message: string;
	source?: string;
}

const SEVERITY = ["error", "warning", "info", "hint"] as const;
const DIAGNOSTIC_TIMEOUT_MS = 4_000;

import type { NativeTool, NativeToolResult } from "@allweave/kernel";

/** Reads agent/lsp.json; a missing or malformed file means LSP is not configured. */
export async function loadLspConfig(agentDirectory: string): Promise<LspConfig> {
	const path = join(agentDirectory, "lsp.json");
	if (!existsSync(path)) return { servers: {} };
	try {
		const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<LspConfig>;
		const servers: Record<string, LspServerConfig> = {};
		for (const [name, config] of Object.entries(parsed.servers ?? {})) {
			if (
				typeof config?.command === "string" &&
				config.command.trim() &&
				Array.isArray(config.extensions) &&
				config.extensions.length > 0
			) {
				servers[name] = {
					command: config.command,
					extensions: config.extensions.filter((entry): entry is string => typeof entry === "string"),
					...(Array.isArray(config.args)
						? { args: config.args.filter((arg): arg is string => typeof arg === "string") }
						: {}),
				};
			}
		}
		return { servers };
	} catch {
		return { servers: {} };
	}
}

function extensionOf(path: string): string {
	const index = path.lastIndexOf(".");
	return index < 0 ? "" : path.slice(index).toLowerCase();
}

/** One language server process per workspace, started on first use. */
export class LspClient {
	readonly name: string;
	private readonly root: string;
	private readonly config: LspServerConfig;
	private readonly diagnostics = new Map<string, FileDiagnostic[]>();
	private process?: ChildProcess;
	private connection?: MessageConnection;
	private initialized?: Promise<void>;

	constructor(name: string, root: string, config: LspServerConfig) {
		this.name = name;
		this.root = root;
		this.config = config;
	}

	private async ensure(): Promise<MessageConnection> {
		if (this.connection) return this.connection;
		if (this.initialized) {
			await this.initialized;
			return this.connection!;
		}
		this.initialized = (async () => {
			let failed = false;
			const child = spawn(this.config.command, this.config.args ?? [], {
				cwd: this.root,
				stdio: ["pipe", "pipe", "ignore"],
				windowsHide: true,
			});
			child.once("error", (error) => {
				failed = true;
				this.process = undefined;
				this.connection = undefined;
				throw error;
			});
			child.once("exit", () => {
				this.process = undefined;
				this.connection = undefined;
				if (failed) return;
			});
			if (!child.stdin || !child.stdout) throw new Error("language server stdio is unavailable");
			this.process = child;
			const connection = createMessageConnection(
				new StreamMessageReader(child.stdout),
				new StreamMessageWriter(child.stdin),
			);
			connection.onNotification(
				"textDocument/publishDiagnostics",
				(params: {
					uri: string;
					diagnostics: Array<{
						range: { start: { line: number; character: number } };
						severity?: number;
						message: string;
						source?: string;
					}>;
				}) => {
					const path = fileURLToPath(params.uri);
					this.diagnostics.set(
						resolve(path),
						params.diagnostics.map((item) => this.toDiagnostic(item)),
					);
				},
			);
			connection.listen();
			this.connection = connection;
			await Promise.race([
				connection.sendRequest("initialize", {
					processId: process.pid,
					rootUri: pathToFileURL(this.root).toString(),
					capabilities: {},
					workspaceFolders: null,
				}),
				new Promise((_, reject) =>
					setTimeout(() => reject(new Error(`language server ${this.name} did not initialise in time`)), 10_000),
				),
			]);
			connection.sendNotification("initialized", {});
		})();
		await this.initialized;
		return this.connection!;
	}

	private toDiagnostic(item: {
		range: { start: { line: number; character: number } };
		severity?: number;
		message: string;
		source?: string;
	}): FileDiagnostic {
		return {
			line: item.range.start.line + 1,
			character: item.range.start.character + 1,
			severity: SEVERITY[(item.severity ?? 1) - 1] ?? "error",
			message: item.message,
			...(item.source ? { source: item.source } : {}),
		};
	}

	/** Opens a file and waits briefly for the server to publish diagnostics. */
	async diagnosticsFor(path: string): Promise<FileDiagnostic[]> {
		const absolute = resolve(path);
		const connection = await this.ensure();
		const text = await readFile(absolute, "utf8");
		connection.sendNotification("textDocument/didOpen", {
			textDocument: {
				uri: pathToFileURL(absolute).toString(),
				languageId: extensionOf(absolute).replace(".", "") || "plaintext",
				version: 1,
				text,
			},
		});
		const deadline = Date.now() + DIAGNOSTIC_TIMEOUT_MS;
		while (Date.now() < deadline && !this.diagnostics.has(absolute)) {
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		return this.diagnostics.get(absolute) ?? [];
	}

	async dispose(): Promise<void> {
		try {
			await this.connection?.sendRequest("shutdown");
			this.connection?.sendNotification("exit");
		} catch {
			// The server may already be gone.
		}
		this.connection?.dispose();
		this.connection = undefined;
		const child = this.process;
		this.process = undefined;
		if (!child || child.exitCode !== null || child.killed) return;
		// Wait for the process so callers can remove the workspace right away.
		await new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, 2_000);
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
			child.kill();
		});
	}
}

/** Picks the configured server that handles a file extension. */
export function serverFor(config: LspConfig, path: string): { name: string; config: LspServerConfig } | undefined {
	const extension = extensionOf(path);
	return Object.entries(config.servers)
		.filter(([, server]) => server.extensions.includes(extension))
		.map(([name, server]) => ({ name, config: server }))
		.at(0);
}

/** Agent-facing diagnostics tool; no server is started until it is used. */
export function createLspDiagnosticsTool(options: {
	root: string;
	agentDirectory: string;
	clients: Map<string, LspClient>;
}): NativeTool {
	return {
		name: "lsp_diagnostics",
		description:
			"Report language-server diagnostics for one file (errors and warnings with line numbers). Requires agent/lsp.json.",
		parameters: {
			type: "object",
			properties: { path: { type: "string", description: "File path relative to the workspace" } },
			required: ["path"],
			additionalProperties: false,
		},
		readOnly: true,
		execute: async (input): Promise<NativeToolResult> => {
			const path = typeof input.path === "string" ? input.path.trim() : "";
			if (!path) return { content: "path is required", isError: true };
			const config = await loadLspConfig(options.agentDirectory);
			if (Object.keys(config.servers).length === 0) {
				return {
					content: "未配置语言服务器：请在 agent/lsp.json 中声明 servers（command、extensions）。",
					isError: true,
				};
			}
			const server = serverFor(config, path);
			if (!server) return { content: `${path} 没有匹配的语言服务器配置`, isError: true };
			const key = `${server.name}\0${options.root}`;
			let client = options.clients.get(key);
			if (!client) {
				client = new LspClient(server.name, options.root, server.config);
				options.clients.set(key, client);
			}
			const diagnostics = await client.diagnosticsFor(join(options.root, path));
			if (diagnostics.length === 0) return { content: `${path} 没有诊断问题` };
			return {
				content: diagnostics
					.map((item) => `${path}:${item.line}:${item.character} ${item.severity}: ${item.message}`)
					.join("\n"),
			};
		},
	};
}
