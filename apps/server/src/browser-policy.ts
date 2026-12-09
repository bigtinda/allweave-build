/**
 * Host policy for the shared browser.
 *
 * The browser is a local tool, but an agent can be steered by untrusted page
 * content, so it must not reach loopback, private networks, link-local or cloud
 * metadata endpoints by default. Users can allow individual hosts explicitly;
 * the allow list is persisted next to the other server data.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { HttpError } from "./security.ts";

export type BrowserHostClass = "public" | "loopback" | "private" | "metadata";

const metadataHosts = new Set([
	"169.254.169.254",
	"100.100.100.200",
	"168.63.129.16",
	"metadata.google.internal",
	"metadata.azure.internal",
	"fd00:ec2::254",
]);

const privateSuffixes = [".local", ".internal", ".home.arpa"];

function normalize(hostname: string): string {
	return hostname
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/gu, "")
		.replace(/\.$/u, "");
}

function isIPv4(host: string): boolean {
	return /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host);
}

function ipv4Octets(host: string): number[] | undefined {
	if (!isIPv4(host)) return undefined;
	const parts = host.split(".").map(Number);
	return parts.every((part) => part >= 0 && part <= 255) ? parts : undefined;
}

/** Classify a hostname for the browser policy. */
export function classifyBrowserHost(hostname: string): BrowserHostClass {
	const host = normalize(hostname);
	if (!host) return "private";
	if (metadataHosts.has(host)) return "metadata";
	if (host === "localhost" || host.endsWith(".localhost")) return "loopback";
	if (host === "::1" || host === "0.0.0.0" || host === "::") return "loopback";
	if (/^f[cd][0-9a-f]{2}:/u.test(host)) return "private";
	if (/^fe[89ab][0-9a-f]:/u.test(host)) return "metadata";
	const octets = ipv4Octets(host);
	if (octets) {
		const [a, b] = octets as [number, number, number, number];
		if (a === 127) return "loopback";
		if (a === 169 && b === 254) return "metadata";
		if (a === 10 || a === 0) return "private";
		if (a === 192 && b === 168) return "private";
		if (a === 172 && b >= 16 && b <= 31) return "private";
		if (a === 100 && b >= 64 && b <= 127) return "private";
		return "public";
	}
	if (privateSuffixes.some((suffix) => host.endsWith(suffix))) return "private";
	return "public";
}

export interface BrowserPolicyState {
	allowedHosts: string[];
}

/** Persisted allow list for the shared browser. */
export class BrowserPolicy {
	private readonly file: string | undefined;
	private allowed: Set<string>;

	constructor(options: { file?: string; allowedHosts?: Iterable<string> } = {}) {
		this.file = options.file;
		this.allowed = new Set([...(options.allowedHosts ?? [])].map(normalize).filter(Boolean));
	}

	static async load(file: string): Promise<BrowserPolicy> {
		const content = await readFile(file, "utf8").catch(() => undefined);
		if (!content) return new BrowserPolicy({ file });
		try {
			const parsed = JSON.parse(content) as { allowedHosts?: unknown };
			const allowedHosts = Array.isArray(parsed.allowedHosts)
				? parsed.allowedHosts.filter((host): host is string => typeof host === "string")
				: [];
			return new BrowserPolicy({ file, allowedHosts });
		} catch {
			return new BrowserPolicy({ file });
		}
	}

	list(): string[] {
		return [...this.allowed].sort();
	}

	/** A host is blocked unless it is public or explicitly allowed. */
	allows(hostname: string): boolean {
		const host = normalize(hostname);
		if (!host) return false;
		if (this.allowed.has(host)) return true;
		return classifyBrowserHost(host) === "public";
	}

	/** Why a host is blocked, or undefined when it is allowed. */
	blockReason(hostname: string): BrowserHostClass | undefined {
		const host = normalize(hostname);
		if (this.allows(host)) return undefined;
		const classification = classifyBrowserHost(host);
		return classification === "public" ? "private" : classification;
	}

	async allow(hostname: string): Promise<string[]> {
		const host = normalize(hostname);
		if (!host || host.includes("/")) throw new HttpError(400, "请输入不含路径的主机名");
		if (classifyBrowserHost(host) === "metadata") {
			throw new HttpError(403, "云元数据地址不能被允许");
		}
		this.allowed.add(host);
		await this.persist();
		return this.list();
	}

	async disallow(hostname: string): Promise<string[]> {
		this.allowed.delete(normalize(hostname));
		await this.persist();
		return this.list();
	}

	private async persist(): Promise<void> {
		if (!this.file) return;
		const state: BrowserPolicyState = { allowedHosts: this.list() };
		await mkdir(dirname(this.file), { recursive: true });
		const temporary = `${this.file}.${randomUUID()}.tmp`;
		await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		await rename(temporary, this.file);
	}
}
