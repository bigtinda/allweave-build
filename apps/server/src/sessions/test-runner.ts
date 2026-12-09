import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { NativeTool, NativeToolResult } from "@allweave/kernel";
import type { TaskRegistry } from "../tasks.ts";

const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const MAX_OUTPUT_BYTES = 200_000;

export interface TestCounts {
	passed: number;
	failed: number;
	skipped: number;
}

export interface TestRunResult {
	command: string;
	exitCode: number | null;
	durationMs: number;
	timedOut: boolean;
	counts?: TestCounts;
	/** Lines that look like failures, for a quick summary. */
	failures: string[];
	output: string;
}

/** Detects a test command from package scripts; `undefined` means nothing to run. */
export async function detectTestCommand(cwd: string): Promise<string | undefined> {
	const file = join(cwd, "package.json");
	if (!existsSync(file)) return undefined;
	try {
		const parsed = JSON.parse(await readFile(file, "utf8")) as {
			scripts?: Record<string, string>;
			packageManager?: string;
		};
		const scripts = parsed.scripts ?? {};
		const runner = parsed.packageManager?.startsWith("pnpm")
			? "pnpm"
			: parsed.packageManager?.startsWith("yarn")
				? "yarn"
				: "npm";
		if (scripts.test && !/no test specified/iu.test(scripts.test)) return `${runner} test`;
		if (scripts["test:unit"]) return `${runner} run test:unit`;
		return undefined;
	} catch {
		return undefined;
	}
}

/** Parses common test output formats into pass/fail/skip counts. */
export function parseTestCounts(output: string): TestCounts | undefined {
	const counts: TestCounts = { passed: 0, failed: 0, skipped: 0 };
	let found = false;
	for (const pattern of [/^ℹ pass (\d+)$/gmu, /^# pass (\d+)$/gmu, /(\d+) passed/gmu, /(\d+) passing/gmu]) {
		for (const match of output.matchAll(pattern)) {
			counts.passed += Number(match[1]);
			found = true;
		}
	}
	for (const pattern of [/^ℹ fail (\d+)$/gmu, /^# fail (\d+)$/gmu, /(\d+) failed/gmu, /(\d+) failing/gmu]) {
		for (const match of output.matchAll(pattern)) {
			counts.failed += Number(match[1]);
			found = true;
		}
	}
	for (const pattern of [/^ℹ skipped (\d+)$/gmu, /^# skip (\d+)$/gmu, /(\d+) skipped/gmu]) {
		for (const match of output.matchAll(pattern)) {
			counts.skipped += Number(match[1]);
			found = true;
		}
	}
	return found ? counts : undefined;
}

/** Lines worth showing in the summary: failing test names and assertion errors. */
export function failureLines(output: string): string[] {
	const lines = output.split(/\r?\n/u);
	const result: string[] = [];
	for (const line of lines) {
		if (/^\s*(✖|×|FAIL|AssertionError|Error:)/u.test(line)) result.push(line.trim().slice(0, 300));
		if (result.length >= 20) break;
	}
	return result;
}

/** Runs a command and collects bounded output. */
export function runCommand(
	command: string,
	options: { cwd: string; timeoutMs?: number; signal?: AbortSignal },
): Promise<TestRunResult> {
	const started = Date.now();
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	// A nested `node --test` must start a fresh run instead of inheriting this one.
	const environment = { ...process.env };
	delete environment.NODE_TEST_CONTEXT;
	delete environment.NODE_OPTIONS;
	delete environment.NODE_V8_COVERAGE;
	return new Promise((resolve) => {
		const child = spawn(command, {
			cwd: options.cwd,
			shell: true,
			windowsHide: true,
			env: environment,
		});
		let output = "";
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, timeoutMs);
		const collect = (chunk: Buffer): void => {
			if (output.length < MAX_OUTPUT_BYTES) output += chunk.toString("utf8");
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		options.signal?.addEventListener("abort", () => child.kill(), { once: true });
		child.once("error", (error) => {
			clearTimeout(timer);
			resolve({
				command,
				exitCode: null,
				durationMs: Date.now() - started,
				timedOut: false,
				failures: [error.message],
				output: `${output}\n${error.message}`,
			});
		});
		child.once("close", (code) => {
			clearTimeout(timer);
			resolve({
				command,
				exitCode: code,
				durationMs: Date.now() - started,
				timedOut,
				...(parseTestCounts(output) ? { counts: parseTestCounts(output) } : {}),
				failures: failureLines(output),
				output: output.length > MAX_OUTPUT_BYTES ? `${output.slice(0, MAX_OUTPUT_BYTES)}\n…(输出已截断)` : output,
			});
		});
	});
}

function summary(result: TestRunResult): string {
	const seconds = (result.durationMs / 1000).toFixed(1);
	const counts = result.counts
		? `，通过 ${result.counts.passed} / 失败 ${result.counts.failed} / 跳过 ${result.counts.skipped}`
		: "";
	const status = result.timedOut ? "超时" : result.exitCode === 0 ? "成功" : `失败（退出码 ${result.exitCode}）`;
	const failures = result.failures.length ? `\n\n失败项：\n${result.failures.join("\n")}` : "";
	const tail = result.output.length > 8_000 ? `${result.output.slice(-8_000)}` : result.output;
	return `命令：${result.command}\n结果：${status}${counts}，耗时 ${seconds}s${failures}\n\n输出（尾部）：\n${tail}`;
}

/** Wraps the test tool so a run shows up in the task panel with its output. */
export function createTaskTrackedTestTool(options: {
	tool: NativeTool;
	tasks: TaskRegistry;
	sessionId: string;
	cwd: string;
}): NativeTool {
	return {
		...options.tool,
		execute: async (input, context): Promise<NativeToolResult> => {
			const explicit = typeof input.command === "string" ? input.command.trim() : "";
			const label = explicit || (await detectTestCommand(options.cwd)) || "run_tests";
			const state = { output: "", running: true, exitCode: null as number | null };
			options.tasks.add({
				sessionId: options.sessionId,
				kind: "test",
				label,
				cwd: options.cwd,
				handle: {
					read: (offset) => ({
						data: state.output.slice(Math.min(offset, state.output.length)),
						nextOffset: state.output.length,
						running: state.running,
						exitCode: state.exitCode,
					}),
					// Test runs are synchronous inside a tool call and cannot be killed.
					kill: () => {},
				},
			});
			try {
				const result = await options.tool.execute(input, context);
				state.output = result.content;
				state.running = false;
				state.exitCode = result.isError ? 1 : 0;
				return result;
			} catch (error) {
				state.output = error instanceof Error ? error.message : String(error);
				state.running = false;
				state.exitCode = 1;
				throw error;
			}
		},
	};
}

/** A tool that runs the project's tests and reports a compact summary. */
export function createTestRunnerTool(options: { cwd: string }): NativeTool {
	return {
		name: "run_tests",
		description:
			"Run the project's test command. Without `command`, uses the package.json test script. Returns pass/fail counts and failing tests instead of the full log.",
		parameters: {
			type: "object",
			properties: {
				command: { type: "string", description: "Explicit command; defaults to the package test script" },
				timeoutMs: { type: "number", description: `Timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS})` },
			},
			additionalProperties: false,
		},
		readOnly: false,
		execute: async (input, context): Promise<NativeToolResult> => {
			const explicit = typeof input.command === "string" ? input.command.trim() : "";
			const command = explicit || (await detectTestCommand(options.cwd));
			if (!command) {
				return {
					content: "未找到测试命令：package.json 没有 test 脚本，请通过 command 参数指定。",
					isError: true,
				};
			}
			const timeoutMs =
				typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
					? Math.min(input.timeoutMs, DEFAULT_TIMEOUT_MS)
					: undefined;
			const result = await runCommand(command, {
				cwd: options.cwd,
				signal: context.signal,
				...(timeoutMs ? { timeoutMs } : {}),
			});
			return { content: summary(result), isError: result.exitCode !== 0 || result.timedOut };
		},
	};
}
