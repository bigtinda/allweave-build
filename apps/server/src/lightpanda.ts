import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { NativeTool, NativeToolResult } from "@allweave/kernel";
import type { BrowserPolicy } from "./browser-policy.ts";

const MAX_OUTPUT = 200_000;
const DEFAULT_MAX_BYTES = 120_000;
let cachedBinary: string | null | undefined;

/**
 * Locate an optional, user-installed Lightpanda binary.
 *
 * Lightpanda is AGPL-3.0 and is not shipped with this MIT product. It is only
 * used when the user installs it and sets LIGHTPANDA_BIN or exposes it on PATH.
 */
function findBinary(): string | null {
	if (cachedBinary !== undefined) return cachedBinary;
	const configured = process.env.LIGHTPANDA_BIN || process.env.LIGHTPANDA_EXECUTABLE_PATH;
	if (configured) {
		cachedBinary = existsSync(configured) ? configured : null;
		return cachedBinary;
	}
	const probe = spawnSync("lightpanda", ["--version"], { timeout: 2_000, encoding: "utf8" });
	cachedBinary = probe.status === 0 ? "lightpanda" : null;
	return cachedBinary;
}

export interface LightpandaStatus {
	available: boolean;
	path?: string;
}

/** Report whether the optional binary was found; detection is cached until restart. */
export function lightpandaStatus(): LightpandaStatus {
	if (process.env.ALLWEAVE_LIGHTPANDA === "off") return { available: false };
	const binary = findBinary();
	return binary ? { available: true, path: binary } : { available: false };
}

function classifyError(error: unknown): NativeToolResult {
	return {
		content: `Lightpanda fetch failed: ${error instanceof Error ? error.message : String(error)}`,
		isError: true,
	};
}

/** Optional lightweight headless fetch. Returns Markdown instead of a visual browser stream. */
export function createLightpandaFetchTool(policy: BrowserPolicy): NativeTool | undefined {
	const binary = findBinary();
	if (!binary || process.env.ALLWEAVE_LIGHTPANDA === "off") return undefined;
	return {
		name: "lightpanda_fetch",
		description:
			"Fetch a public web page through the optional Lightpanda headless browser and return Markdown. Requires a user-installed Lightpanda (AGPL-3.0, not bundled). Blocks loopback, private networks and metadata hosts unless explicitly allowed in browser settings.",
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
			const url = String(input.url ?? "");
			let target: URL;
			try {
				target = new URL(url);
			} catch {
				return { content: "Invalid URL", isError: true };
			}
			if (target.protocol !== "http:" && target.protocol !== "https:") {
				return { content: "Only http and https URLs are supported", isError: true };
			}
			const blocked = policy.blockReason(target.hostname);
			if (blocked) {
				return {
					content: `Lightpanda fetch blocked: ${target.hostname} is ${blocked}; add it to the browser allow list first`,
					isError: true,
				};
			}
			const maxBytes = Math.min(
				MAX_OUTPUT,
				Math.max(1_000, Number.isFinite(Number(input.maxBytes)) ? Number(input.maxBytes) : DEFAULT_MAX_BYTES),
			);
			return await new Promise<NativeToolResult>((resolve) => {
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
					{ signal: context.signal, stdio: ["ignore", "pipe", "pipe"] },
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
				child.once("error", (error) => finish(classifyError(error)));
				child.once("close", (code) => {
					if (code === 0 && stdout.trim()) {
						finish({ content: stdout.slice(0, MAX_OUTPUT) });
						return;
					}
					finish({
						content: stderr.trim() || `Lightpanda exited with code ${code ?? "unknown"}`,
						isError: true,
					});
				});
			});
		},
	};
}
