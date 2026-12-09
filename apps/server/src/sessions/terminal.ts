import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TextDecoder } from "node:util";
import { HttpError } from "../security.ts";

const MAX_OUTPUT_BYTES = 200_000;
const MAX_RUNS = 8;

export type TerminalShell = "powershell" | "cmd" | "bash";

type OutputEncoding = "utf-8" | "gbk";

interface ShellSpec {
	file: string;
	args: string[];
	encoding: OutputEncoding;
}

function findWindowsBash(): string | null {
	const candidates = [
		join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"),
		join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "usr", "bin", "bash.exe"),
		join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
	];
	return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function findBash(): string | null {
	if (process.platform === "win32") return findWindowsBash();
	for (const candidate of ["/bin/bash", "/bin/sh"]) {
		if (existsSync(candidate)) return candidate;
	}
	return null;
}

function availableShells(): TerminalShell[] {
	if (process.platform === "win32") {
		const shells: TerminalShell[] = ["powershell", "cmd"];
		if (findWindowsBash()) shells.push("bash");
		return shells;
	}
	return findBash() ? ["bash"] : [];
}

function defaultShell(): TerminalShell {
	const shells = availableShells();
	return shells[0] ?? (process.platform === "win32" ? "powershell" : "bash");
}

export interface TerminalRun {
	id: string;
	sessionId: string;
	command: string;
	shell: TerminalShell;
	output: string;
	startedAt: string;
	running: boolean;
	exitCode: number | null;
	killed: boolean;
}

interface RunState extends TerminalRun {
	child: ChildProcess;
}

/**
 * Runs commands for the terminal panel. There is no PTY: output is streamed in
 * chunks and the panel polls, so interactive full-screen programs are not
 * supported. This keeps the single-process build free of native modules.
 */
export class TerminalService {
	private readonly runs = new Map<string, RunState>();

	shells(): TerminalShell[] {
		return availableShells();
	}

	start(sessionId: string, cwd: string, command: string, requestedShell?: TerminalShell): TerminalRun {
		const trimmed = command.trim();
		if (!trimmed) throw new HttpError(400, "命令不能为空");
		const shell = requestedShell ?? defaultShell();
		const spec = this.resolveShell(shell, trimmed);
		for (const run of this.runs.values()) {
			if (run.running && run.sessionId === sessionId) throw new HttpError(409, "此会话已有终端命令在运行");
		}
		if ([...this.runs.values()].filter((run) => run.running).length >= MAX_RUNS) {
			throw new HttpError(429, "同时运行的终端命令过多");
		}
		const environment = { ...process.env };
		delete environment.NODE_TEST_CONTEXT;
		delete environment.NODE_OPTIONS;
		environment.TERM ??= "xterm-256color";
		if (shell !== "cmd") {
			environment.LANG ??= "C.UTF-8";
			environment.LC_ALL ??= "C.UTF-8";
			environment.PYTHONIOENCODING ??= "utf-8";
		}
		const child = spawn(spec.file, spec.args, {
			cwd,
			windowsHide: true,
			env: environment,
			shell: false,
		});
		const state: RunState = {
			id: randomUUID(),
			sessionId,
			command: trimmed,
			shell,
			output: "",
			startedAt: new Date().toISOString(),
			running: true,
			exitCode: null,
			killed: false,
			child,
		};
		const stdoutDecoder = new TextDecoder(spec.encoding);
		const stderrDecoder = new TextDecoder(spec.encoding);
		const append =
			(decoder: TextDecoder) =>
			(chunk: Buffer): void => {
				if (state.output.length >= MAX_OUTPUT_BYTES) return;
				state.output += decoder.decode(chunk, { stream: true });
			};
		child.stdout?.on("data", append(stdoutDecoder));
		child.stderr?.on("data", append(stderrDecoder));
		child.once("error", (error) => {
			state.running = false;
			state.output += `\n[terminal] ${error.message}`;
		});
		child.once("close", (code) => {
			state.output += stdoutDecoder.decode();
			state.output += stderrDecoder.decode();
			state.running = false;
			state.exitCode = code;
		});
		this.runs.set(state.id, state);
		return this.view(state);
	}

	private resolveShell(shell: TerminalShell, command: string): ShellSpec {
		if (!availableShells().includes(shell)) {
			throw new HttpError(400, `当前系统不支持 ${shell}`);
		}
		if (shell === "powershell") {
			const commandPrefix =
				"[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; ";
			return {
				file: "powershell.exe",
				args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `${commandPrefix}${command}`],
				encoding: "utf-8",
			};
		}
		if (shell === "cmd") {
			return {
				file: process.env.ComSpec ?? "cmd.exe",
				args: ["/d", "/s", "/c", command],
				encoding: "gbk",
			};
		}
		const bash = findBash();
		if (!bash) throw new HttpError(400, "未找到 Bash");
		return { file: bash, args: ["-c", command], encoding: "utf-8" };
	}

	/** Output from `offset` onward, plus whether the command is still running. */
	read(
		sessionId: string,
		runId: string,
		offset = 0,
	): { data: string; nextOffset: number; running: boolean; exitCode: number | null; killed: boolean } {
		const run = this.runs.get(runId);
		if (!run || run.sessionId !== sessionId) throw new HttpError(404, "终端命令不存在");
		const start = Math.max(0, Math.min(offset, run.output.length));
		return {
			data: run.output.slice(start),
			nextOffset: run.output.length,
			running: run.running,
			exitCode: run.exitCode,
			killed: run.killed,
		};
	}

	clearFinished(sessionId: string): void {
		for (const [id, run] of this.runs) {
			if (run.sessionId === sessionId && !run.running) this.runs.delete(id);
		}
	}

	kill(sessionId: string, runId: string): TerminalRun {
		const run = this.runs.get(runId);
		if (!run || run.sessionId !== sessionId) throw new HttpError(404, "终端命令不存在");
		if (run.running) {
			run.killed = true;
			run.child.kill();
		}
		return this.view(run);
	}

	closeSession(sessionId: string): void {
		for (const run of this.runs.values()) {
			if (run.sessionId === sessionId && run.running) run.child.kill();
		}
	}

	closeAll(): void {
		for (const run of this.runs.values()) if (run.running) run.child.kill();
		this.runs.clear();
	}

	private view(run: RunState): TerminalRun {
		return {
			id: run.id,
			sessionId: run.sessionId,
			command: run.command,
			shell: run.shell,
			output: run.output,
			startedAt: run.startedAt,
			running: run.running,
			exitCode: run.exitCode,
			killed: run.killed,
		};
	}
}
