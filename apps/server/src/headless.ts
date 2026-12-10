import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NativeTool, NativeToolResult } from "@allweave/kernel";
import { chromium } from "playwright-core";
import type { BrowserPolicy } from "./browser-policy.ts";

const MAX_OUTPUT = 200_000;
const DEFAULT_MAX_BYTES = 120_000;
const FETCH_TIMEOUT_MS = 30_000;

export type HeadlessEngine = { kind: "lightpanda"; path: string } | { kind: "edge"; channel: "msedge" | "chrome" };

let cached: HeadlessEngine | null | undefined;

/**
 * Bundled Lightpanda lives beside the runtime (`<install>/vendor/lightpanda`).
 * A user can still point ALLWEAVE_LIGHTPANDA_BIN at another build, and PATH is
 * the fallback for development. Platforms without a native Lightpanda build
 * (Windows, macOS) use the installed Edge/Chrome through Playwright instead.
 */
function detect(): HeadlessEngine | undefined {
	if (process.env.ALLWEAVE_HEADLESS === "off") return undefined;
	const configured = process.env.ALLWEAVE_LIGHTPANDA_BIN;
	if (configured && existsSync(configured)) return { kind: "lightpanda", path: configured };
	const name = process.platform === "win32" ? "lightpanda.exe" : "lightpanda";
	for (const candidate of [
		join(process.cwd(), "..", "vendor", "lightpanda", name),
		join(process.cwd(), "vendor", "lightpanda", name),
	]) {
		if (existsSync(candidate)) return { kind: "lightpanda", path: candidate };
	}
	const probe = spawnSync("lightpanda", ["--version"], { timeout: 2_000, encoding: "utf8" });
	if (probe.status === 0) return { kind: "lightpanda", path: "lightpanda" };
	if (process.platform === "win32") return { kind: "edge", channel: "msedge" };
	if (process.platform === "darwin") return { kind: "edge", channel: "chrome" };
	return undefined;
}

export function headlessEngine(): HeadlessEngine | undefined {
	if (cached === undefined) cached = detect() ?? null;
	return cached ?? undefined;
}

/** Tests change the environment; production detects once per process. */
export function resetHeadlessEngine(): void {
	cached = undefined;
}

export interface HeadlessStatus {
	available: boolean;
	engine?: "lightpanda" | "edge";
	path?: string;
	version?: string;
}

export function headlessStatus(): HeadlessStatus {
	const engine = headlessEngine();
	if (!engine) return { available: false };
	if (engine.kind === "lightpanda") {
		const path = engine.path;
		const version = existsSync(join(process.cwd(), "..", "vendor", "lightpanda", "VERSION")) ? "bundled" : undefined;
		return { available: true, engine: "lightpanda", path, ...(version ? { version } : {}) };
	}
	return { available: true, engine: "edge" };
}

function failure(message: string): NativeToolResult {
	return { content: `Headless fetch failed: ${message}`, isError: true };
}

function checkedTarget(policy: BrowserPolicy, raw: string): { target: URL } | { error: NativeToolResult } {
	let target: URL;
	try {
		target = new URL(raw);
	} catch {
		return { error: failure("invalid URL") };
	}
	if (target.protocol !== "http:" && target.protocol !== "https:") {
		return { error: failure("only http and https URLs are supported") };
	}
	const blocked = policy.blockReason(target.hostname);
	if (blocked) {
		return {
			error: failure(`${target.hostname} is ${blocked}; add it to the browser allow list first`),
		};
	}
	return { target };
}

function limit(value: string, maxBytes: number): string {
	return value.length > maxBytes ? `${value.slice(0, maxBytes)}\n[结果已截断]` : value;
}

function runLightpanda(binary: string, target: URL, maxBytes: number, signal: AbortSignal): Promise<NativeToolResult> {
	return new Promise((resolve) => {
		let stdout = "";
		let stderr = "";
		let settled = false;
		const finish = (result: NativeToolResult): void => {
			if (settled) return;
			settled = true;
			resolve(result);
		};
		const child = spawn(
			binary,
			[
				"fetch",
				target.toString(),
				"--dump",
				"markdown",
				"--dump-max-bytes",
				String(maxBytes),
				"--obey-robots",
				"--wait-until",
				"load",
				"--wait-ms",
				"15000",
				"--terminate-ms",
				"30000",
				"--log-level",
				"error",
			],
			{ signal, stdio: ["ignore", "pipe", "pipe"] },
		);
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
			if (stdout.length > MAX_OUTPUT) child.kill();
		});
		child.stderr.on("data", (chunk: string) => {
			stderr = `${stderr}${chunk}`.slice(-4_000);
		});
		child.once("error", (error) => finish(failure(error.message)));
		child.once("close", (code) => {
			if (code === 0 && stdout.trim()) {
				finish({ content: stdout.slice(0, MAX_OUTPUT) });
				return;
			}
			finish(failure(stderr.trim() || `Lightpanda exited with code ${code ?? "unknown"}`));
		});
	});
}

async function runEdge(
	channel: "msedge" | "chrome",
	target: URL,
	maxBytes: number,
	signal: AbortSignal,
): Promise<NativeToolResult> {
	const browser = await chromium.launch({ channel, headless: true });
	try {
		const context = await browser.newContext();
		const page = await context.newPage();
		signal.addEventListener("abort", () => void browser.close(), { once: true });
		await page.goto(target.toString(), { waitUntil: "load", timeout: FETCH_TIMEOUT_MS });
		const text = String((await page.evaluate('document.body ? document.body.innerText : ""')) ?? "");
		return { content: limit(text.trim(), maxBytes) || "(empty page)" };
	} finally {
		await browser.close();
	}
}

/** Built-in read-only fetch. Uses bundled Lightpanda, or system Edge/Chrome where Lightpanda has no build. */
export function createHeadlessFetchTool(policy: BrowserPolicy): NativeTool | undefined {
	const engine = headlessEngine();
	if (!engine) return undefined;
	return {
		name: "web_fetch",
		description:
			"Fetch a public web page with the built-in headless browser and return readable text (Markdown with Lightpanda, inner text with Edge). Blocks loopback, private networks and metadata hosts unless explicitly allowed in browser settings.",
		parameters: {
			type: "object",
			properties: {
				url: { type: "string" },
				maxBytes: { type: "number" },
			},
			required: ["url"],
			additionalProperties: false,
		},
		readOnly: true,
		execute: async (input, context) => {
			const checked = checkedTarget(policy, String(input.url ?? ""));
			if ("error" in checked) return checked.error;
			const maxBytes = Math.min(
				MAX_OUTPUT,
				Math.max(1_000, Number.isFinite(Number(input.maxBytes)) ? Number(input.maxBytes) : DEFAULT_MAX_BYTES),
			);
			if (engine.kind === "lightpanda") return runLightpanda(engine.path, checked.target, maxBytes, context.signal);
			try {
				return await runEdge(engine.channel, checked.target, maxBytes, context.signal);
			} catch (error) {
				return failure(error instanceof Error ? error.message : String(error));
			}
		},
	};
}
