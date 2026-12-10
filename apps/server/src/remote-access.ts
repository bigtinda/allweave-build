import { createHmac, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { tokenMatches } from "./security.ts";

const USERNAME = "allweave";
const COOKIE = "allweave_remote";
const PAIR_TTL_MS = 5 * 60_000;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

interface StoredAccess {
	password: string;
	secret: string;
	createdAt: string;
}

export interface RemoteAccessOptions {
	directory: string;
	port: number;
	enabled: boolean;
	host?: string;
	password?: string;
	publicUrl?: string;
	extraHosts?: string[];
	extraOrigins?: string[];
	/** Current public tunnel URL, when the OpenTunnel sidecar is connected. */
	tunnelUrl?: () => string | undefined;
}

export interface RemoteRequest {
	socket?: { remoteAddress?: string };
	ip?: string;
	headers: Record<string, string | string[] | undefined>;
	protocol?: string;
}

export interface RemoteReply {
	header(name: string, value: string): unknown;
}

export interface RemoteStatus {
	enabled: boolean;
	host: string;
	port: number;
	username: string;
	urls: string[];
	publicUrl?: string;
	password?: string;
}

function isLoopbackHost(host: string): boolean {
	return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

function headerValue(request: RemoteRequest, name: string): string | undefined {
	const value = request.headers[name];
	return Array.isArray(value) ? value[0] : value;
}

function parseCookies(header: string | undefined): Map<string, string> {
	const cookies = new Map<string, string>();
	if (!header) return cookies;
	for (const part of header.split(";")) {
		const separator = part.indexOf("=");
		if (separator <= 0) continue;
		cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
	}
	return cookies;
}

function randomSecret(bytes = 24): string {
	return randomBytes(bytes).toString("base64url");
}

/** True for requests relayed by the tunnel listener; those are never trusted locals. */
export function isTunnelRequest(request: RemoteRequest): boolean {
	return headerValue(request, "x-allweave-tunnel") === "1";
}

/**
 * Opt-in remote access for the workbench.
 *
 * The default stays loopback-only. When ALLWEAVE_REMOTE=1 the server can bind a
 * LAN address, requires HTTP Basic auth or a paired session cookie for remote
 * API/WebSocket calls, and issues one-time pairing links for phones.
 */
export class RemoteAccess {
	readonly enabled: boolean;
	readonly host: string;
	readonly port: number;
	readonly username = USERNAME;
	private readonly password: string;
	private readonly publicUrl: string | undefined;
	private readonly extraHosts: string[];
	private readonly extraOrigins: string[];
	private readonly secret: string;
	private readonly tunnelUrl: (() => string | undefined) | undefined;
	private readonly codes = new Map<string, number>();

	private constructor(options: {
		enabled: boolean;
		host: string;
		port: number;
		password: string;
		secret: string;
		publicUrl?: string;
		extraHosts: string[];
		extraOrigins: string[];
		tunnelUrl?: () => string | undefined;
	}) {
		this.enabled = options.enabled;
		this.host = options.host;
		this.port = options.port;
		this.password = options.password;
		this.secret = options.secret;
		this.publicUrl = options.publicUrl;
		this.extraHosts = options.extraHosts;
		this.extraOrigins = options.extraOrigins;
		this.tunnelUrl = options.tunnelUrl;
	}

	static async create(options: RemoteAccessOptions): Promise<RemoteAccess> {
		const host = options.host ?? "127.0.0.1";
		const enabled = options.enabled || Boolean(options.publicUrl);
		if (!enabled && !isLoopbackHost(host)) {
			throw new Error("Set ALLWEAVE_REMOTE=1 before binding a non-loopback host");
		}
		const stored = await loadOrCreate(options.directory, options.password);
		return new RemoteAccess({
			enabled,
			host,
			port: options.port,
			password: stored.password,
			secret: stored.secret,
			...(options.publicUrl ? { publicUrl: options.publicUrl.replace(/\/$/u, "") } : {}),
			extraHosts: options.extraHosts ?? [],
			extraOrigins: options.extraOrigins ?? [],
			...(options.tunnelUrl ? { tunnelUrl: options.tunnelUrl } : {}),
		});
	}

	/** Pairing is only meaningful when remote access is enabled. */
	isEnabled(): boolean {
		return this.enabled;
	}

	isTrustedLocal(address: string | undefined): boolean {
		if (!address) return false;
		const normalized = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
		return normalized === "127.0.0.1" || normalized === "::1" || normalized === "localhost";
	}

	authorize(request: RemoteRequest): boolean {
		if (!this.enabled && !isTunnelRequest(request)) return true;
		if (!isTunnelRequest(request) && this.isTrustedLocal(request.ip ?? request.socket?.remoteAddress)) return true;
		return this.verifyBasic(request) || this.verifyCookie(request);
	}

	private verifyBasic(request: RemoteRequest): boolean {
		const header = headerValue(request, "authorization");
		if (!header?.startsWith("Basic ")) return false;
		const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf8");
		const separator = decoded.indexOf(":");
		if (separator < 0) return false;
		const username = decoded.slice(0, separator);
		const password = decoded.slice(separator + 1);
		return username === USERNAME && tokenMatches(password, this.password);
	}

	private verifyCookie(request: RemoteRequest): boolean {
		const value = parseCookies(headerValue(request, "cookie")).get(COOKIE);
		if (!value) return false;
		const separator = value.indexOf(".");
		if (separator <= 0) return false;
		const expiry = value.slice(0, separator);
		const signature = value.slice(separator + 1);
		if (!/^\d+$/u.test(expiry) || Number(expiry) < Date.now()) return false;
		return tokenMatches(signature, this.sign(expiry));
	}

	private sign(value: string): string {
		return createHmac("sha256", this.secret).update(value).digest("base64url");
	}

	private sessionValue(): string {
		const expiry = String(Date.now() + SESSION_TTL_SECONDS * 1000);
		return `${expiry}.${this.sign(expiry)}`;
	}

	setSessionCookie(reply: RemoteReply, secure: boolean): void {
		reply.header(
			"Set-Cookie",
			`${COOKIE}=${this.sessionValue()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`,
		);
	}

	issuePairing(): { code: string; expiresAt: string } {
		this.pruneCodes();
		const code = randomSecret(18);
		const expiresAt = Date.now() + PAIR_TTL_MS;
		this.codes.set(code, expiresAt);
		return { code, expiresAt: new Date(expiresAt).toISOString() };
	}

	redeemPairing(code: string): string | undefined {
		this.pruneCodes();
		const expiresAt = this.codes.get(code);
		if (expiresAt === undefined || expiresAt < Date.now()) {
			this.codes.delete(code);
			return undefined;
		}
		this.codes.delete(code);
		return this.sessionValue();
	}

	private pruneCodes(): void {
		const now = Date.now();
		for (const [code, expiresAt] of this.codes) {
			if (expiresAt < now) this.codes.delete(code);
		}
	}

	urls(): string[] {
		const urls: string[] = [];
		const tunnel = this.tunnelUrl?.();
		if (tunnel) urls.push(tunnel);
		if (this.publicUrl) urls.push(this.publicUrl);
		if (this.enabled) {
			for (const entries of Object.values(networkInterfaces())) {
				for (const entry of entries ?? []) {
					if (entry.internal || entry.family !== "IPv4") continue;
					urls.push(`http://${entry.address}:${this.port}`);
				}
			}
		}
		if (urls.length === 0) urls.push(`http://127.0.0.1:${this.port}`);
		return [...new Set(urls)];
	}

	allowedHosts(): string[] {
		const hosts = new Set<string>([`127.0.0.1:${this.port}`, `localhost:${this.port}`, `[::1]:${this.port}`]);
		const tunnel = this.tunnelUrl?.();
		if (tunnel) {
			try {
				hosts.add(new URL(tunnel).host);
			} catch {
				// Ignore a malformed tunnel URL until the next status refresh.
			}
		}
		if (this.enabled || this.publicUrl) {
			for (const url of this.urls()) {
				try {
					hosts.add(new URL(url).host);
				} catch {
					// Ignore malformed public URLs; the explicit extra list still applies.
				}
			}
			for (const host of this.extraHosts) hosts.add(host);
		}
		return [...hosts];
	}

	allowedOrigins(): string[] {
		const origins = new Set<string>([`http://127.0.0.1:${this.port}`, `http://localhost:${this.port}`]);
		const tunnel = this.tunnelUrl?.();
		if (tunnel) {
			try {
				origins.add(new URL(tunnel).origin);
			} catch {
				// Ignore a malformed tunnel URL until the next status refresh.
			}
		}
		if (this.enabled || this.publicUrl) {
			if (this.publicUrl) origins.add(this.publicUrl);
			for (const host of this.allowedHosts()) {
				origins.add(`http://${host}`);
				origins.add(`https://${host}`);
			}
			for (const origin of this.extraOrigins) origins.add(origin);
		}
		return [...origins];
	}

	status(local: boolean): RemoteStatus {
		return {
			enabled: this.enabled,
			host: this.host,
			port: this.port,
			username: USERNAME,
			urls: this.urls(),
			...(this.publicUrl ? { publicUrl: this.publicUrl } : {}),
			...(local && (this.enabled || this.tunnelUrl?.()) ? { password: this.password } : {}),
		};
	}

	pairingBase(): string {
		const tunnel = this.tunnelUrl?.();
		if (tunnel) return tunnel;
		if (this.publicUrl) return this.publicUrl;
		return this.urls().find((url) => !url.includes("127.0.0.1")) ?? this.urls()[0] ?? `http://127.0.0.1:${this.port}`;
	}

	isSecureRequest(request: RemoteRequest): boolean {
		if (isTunnelRequest(request)) return true;
		const forwarded = headerValue(request, "x-forwarded-proto");
		return request.protocol === "https" || forwarded === "https";
	}
}

async function loadOrCreate(directory: string, password: string | undefined): Promise<StoredAccess> {
	const path = join(directory, "remote-access.json");
	let stored: StoredAccess | undefined;
	if (existsSync(path)) {
		try {
			const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<StoredAccess>;
			if (typeof parsed.password === "string" && typeof parsed.secret === "string") {
				stored = {
					password: parsed.password,
					secret: parsed.secret,
					createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date().toISOString(),
				};
			}
		} catch {
			// Rewrite a malformed file with a fresh secret instead of starting unauthenticated.
		}
	}
	const next: StoredAccess = stored ?? {
		password: password ?? randomSecret(18),
		secret: randomSecret(32),
		createdAt: new Date().toISOString(),
	};
	if (password && next.password !== password) next.password = password;
	if (!stored || next.password !== stored.password) {
		await mkdir(directory, { recursive: true });
		await writeFile(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
	}
	return next;
}
