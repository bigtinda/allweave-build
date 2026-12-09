import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/client";
import type { McpAuthConfig } from "./config.ts";

export interface McpOAuthStore {
	tokens?: OAuthTokens;
	clientInformation?: OAuthClientInformationMixed;
	codeVerifier?: string;
	discovery?: unknown;
}

/** Stable loopback port so the registered redirect URI keeps matching. */
export function oauthRedirectPort(
	serverName: string,
	auth: Extract<McpAuthConfig, { grant: "authorization_code" }>,
): number {
	if (auth.redirectPort) return auth.redirectPort;
	const digest = createHash("sha256").update(serverName).digest();
	return 40_000 + (digest.readUInt16BE(0) % 10_000);
}

export function oauthRedirectUrl(port: number): string {
	return `http://127.0.0.1:${port}/callback`;
}

export function oauthStoreFile(directory: string, serverName: string): string {
	const safe = serverName.replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 80);
	return join(directory, `${safe}.json`);
}

/**
 * File-backed OAuth provider. Tokens, the dynamically registered client and the
 * PKCE verifier survive a restart, so the browser flow runs once per server.
 */
export class FileOAuthProvider {
	readonly serverName: string;
	readonly redirectUrl: string;
	readonly clientMetadata: {
		client_name: string;
		redirect_uris: string[];
		grant_types: string[];
		response_types: string[];
		token_endpoint_auth_method: string;
		scope?: string;
	};
	private readonly file: string;
	private readonly auth: Extract<McpAuthConfig, { grant: "authorization_code" }>;
	private readonly onRedirect: (url: URL) => void | Promise<void>;
	private store: McpOAuthStore;
	private verifier?: string;

	constructor(options: {
		serverName: string;
		directory: string;
		auth: Extract<McpAuthConfig, { grant: "authorization_code" }>;
		onRedirect: (url: URL) => void | Promise<void>;
	}) {
		this.serverName = options.serverName;
		this.auth = options.auth;
		this.onRedirect = options.onRedirect;
		this.redirectUrl = oauthRedirectUrl(oauthRedirectPort(options.serverName, options.auth));
		this.file = oauthStoreFile(options.directory, options.serverName);
		this.clientMetadata = {
			client_name: "AllWeave",
			redirect_uris: [this.redirectUrl],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
			...(options.auth.scope ? { scope: options.auth.scope } : {}),
		};
		this.store = this.read();
		this.verifier = this.store.codeVerifier;
	}

	get filePath(): string {
		return this.file;
	}

	/** True when a stored token exists; validity is checked by the server. */
	hasTokens(): boolean {
		return Boolean(this.store.tokens?.access_token);
	}

	tokens(): OAuthTokens | undefined {
		return this.store.tokens;
	}

	clientInformation(): OAuthClientInformationMixed | undefined {
		return this.store.clientInformation;
	}

	state(): string {
		return randomBytes(16).toString("hex");
	}

	codeVerifier(): string {
		if (!this.verifier) {
			this.verifier = randomBytes(32).toString("base64url");
			this.store.codeVerifier = this.verifier;
			this.write();
		}
		return this.verifier;
	}

	saveClientInformation(information: OAuthClientInformationMixed): void {
		this.store.clientInformation = information;
		this.write();
	}

	saveTokens(tokens: OAuthTokens): void {
		this.store.tokens = tokens;
		this.write();
	}

	saveCodeVerifier(verifier: string): void {
		this.verifier = verifier;
		this.store.codeVerifier = verifier;
		this.write();
	}

	async redirectToAuthorization(url: URL): Promise<void> {
		await this.onRedirect(url);
	}

	invalidateCredentials(kind: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
		if (kind === "all") this.store = {};
		else if (kind === "tokens") delete this.store.tokens;
		else if (kind === "client") delete this.store.clientInformation;
		else if (kind === "verifier") {
			delete this.store.codeVerifier;
			this.verifier = undefined;
		} else delete this.store.discovery;
		this.write();
	}

	private read(): McpOAuthStore {
		if (!existsSync(this.file)) return {};
		try {
			const parsed = JSON.parse(readFileSync(this.file, "utf8")) as McpOAuthStore;
			return typeof parsed === "object" && parsed !== null ? parsed : {};
		} catch {
			return {};
		}
	}

	private write(): void {
		mkdirSync(join(this.file, ".."), { recursive: true });
		const temporary = `${this.file}.${process.pid}.tmp`;
		writeFileSync(temporary, `${JSON.stringify(this.store, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		renameSync(temporary, this.file);
	}
}
