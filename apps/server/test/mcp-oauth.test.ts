import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileOAuthProvider, oauthRedirectPort, oauthRedirectUrl, oauthStoreFile } from "@allweave/kernel-adapters";
import { McpOAuthService } from "../src/mcp-oauth.ts";
import { HttpError } from "../src/security.ts";

const auth = { type: "oauth" as const, grant: "authorization_code" as const };

test("a per-server callback port is stable and configurable", () => {
	const first = oauthRedirectPort("github", auth);
	assert.equal(oauthRedirectPort("github", auth), first, "the same server keeps its port");
	assert.notEqual(oauthRedirectPort("gitlab", auth), first);
	assert.equal(oauthRedirectPort("github", { ...auth, redirectPort: 47_000 }), 47_000);
	assert.ok(first >= 40_000 && first < 50_000);
	assert.equal(oauthRedirectUrl(first), `http://127.0.0.1:${first}/callback`);
});

test("tokens, client registration and the verifier persist to disk", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-oauth-store-"));
	try {
		const provider = new FileOAuthProvider({
			serverName: "github",
			directory,
			auth,
			onRedirect: () => {},
		});
		assert.equal(provider.hasTokens(), false);
		assert.equal(provider.clientMetadata.redirect_uris[0], provider.redirectUrl);
		assert.equal(provider.clientMetadata.token_endpoint_auth_method, "none");

		provider.saveClientInformation({ client_id: "client-1" });
		provider.saveTokens({ access_token: "token-1", token_type: "Bearer", refresh_token: "refresh-1" });
		const verifier = provider.codeVerifier();
		assert.ok(verifier.length > 20);

		const restarted = new FileOAuthProvider({ serverName: "github", directory, auth, onRedirect: () => {} });
		assert.equal(restarted.hasTokens(), true);
		assert.equal(restarted.tokens()?.access_token, "token-1");
		assert.equal(restarted.clientInformation()?.client_id, "client-1");
		assert.equal(restarted.codeVerifier(), verifier);

		restarted.invalidateCredentials("tokens");
		assert.equal(restarted.hasTokens(), false);
		const content = JSON.parse(await readFile(oauthStoreFile(directory, "github"), "utf8")) as Record<
			string,
			unknown
		>;
		assert.equal(content.tokens, undefined);
		assert.ok(content.clientInformation, "invalidating tokens keeps the client registration");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("the authorization redirect is delegated to the host", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-oauth-redirect-"));
	try {
		const opened: string[] = [];
		const provider = new FileOAuthProvider({
			serverName: "github",
			directory,
			auth,
			onRedirect: (url) => {
				opened.push(url.toString());
			},
		});
		await provider.redirectToAuthorization(new URL("https://auth.example.com/authorize?state=abc"));
		assert.deepEqual(opened, ["https://auth.example.com/authorize?state=abc"]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("the OAuth service reports status and rejects invalid servers", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-oauth-service-"));
	try {
		await writeFile(
			join(directory, "mcp.json"),
			JSON.stringify({
				mcpServers: {
					github: { url: "https://mcp.example.com/mcp", auth: { ...auth } },
					local: { url: "https://mcp.example.com/other", auth: { type: "bearer", token: "t" } },
				},
			}),
		);
		const service = new McpOAuthService({ agentDirectory: directory });
		const status = service.status("github");
		assert.equal(status.configured, true);
		assert.equal(status.grant, "authorization_code");
		assert.equal(status.authorized, false);

		const bearer = service.status("local");
		assert.equal(bearer.grant, "bearer");
		assert.equal(bearer.authorized, false);
		const unknown = (() => {
			try {
				service.status("missing");
				return undefined;
			} catch (error) {
				return error;
			}
		})();
		assert.ok(unknown instanceof HttpError && unknown.statusCode === 404);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
