import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../src/bootstrap/create-app.ts";

const PORT = 8791;
const HOST = "test.local:8791";
const ORIGIN = `http://${HOST}`;

function basic(password: string): string {
	return `Basic ${Buffer.from(`allweave:${password}`).toString("base64")}`;
}

function cookieHeader(value: string | string[] | undefined): string {
	const first = Array.isArray(value) ? value[0] : value;
	assert.ok(first, "pairing must set a cookie");
	return first.split(";")[0] ?? "";
}

test("remote access requires auth and redeems one-time pairing links", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-remote-"));
	const previous = {
		ALLWEAVE_REMOTE: process.env.ALLWEAVE_REMOTE,
		ALLWEAVE_HOST: process.env.ALLWEAVE_HOST,
		ALLWEAVE_REMOTE_PASSWORD: process.env.ALLWEAVE_REMOTE_PASSWORD,
		ALLWEAVE_REMOTE_HOSTS: process.env.ALLWEAVE_REMOTE_HOSTS,
		ALLWEAVE_REMOTE_ORIGINS: process.env.ALLWEAVE_REMOTE_ORIGINS,
	};
	process.env.ALLWEAVE_REMOTE = "1";
	process.env.ALLWEAVE_HOST = "127.0.0.1";
	process.env.ALLWEAVE_REMOTE_PASSWORD = "test-pass";
	process.env.ALLWEAVE_REMOTE_HOSTS = HOST;
	process.env.ALLWEAVE_REMOTE_ORIGINS = ORIGIN;
	const { app } = await createApp({ directory, roots: [directory], port: PORT, logger: false });
	t.after(async () => {
		await app.close();
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await rm(directory, { recursive: true, force: true });
	});

	const remoteHeaders = { host: HOST, origin: ORIGIN };
	const remoteAddress = "192.168.1.50";
	assert.equal(
		(await app.inject({ method: "GET", url: "/api/health", headers: remoteHeaders, remoteAddress })).statusCode,
		200,
	);
	assert.equal(
		(await app.inject({ method: "GET", url: "/api/sessions", headers: remoteHeaders, remoteAddress })).statusCode,
		401,
	);
	assert.equal(
		(
			await app.inject({
				method: "GET",
				url: "/api/sessions",
				headers: { ...remoteHeaders, authorization: basic("wrong") },
				remoteAddress,
			})
		).statusCode,
		401,
	);
	assert.equal(
		(
			await app.inject({
				method: "GET",
				url: "/api/sessions",
				headers: { ...remoteHeaders, authorization: basic("test-pass") },
				remoteAddress,
			})
		).statusCode,
		200,
	);

	const pair = await app.inject({
		method: "POST",
		url: "/api/remote/pair",
		headers: { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}` },
		remoteAddress: "127.0.0.1",
	});
	assert.equal(pair.statusCode, 200);
	const pairing = pair.json<{ code: string; link: string; password?: string }>();
	assert.match(pairing.link, /\/auth\/connect\//u);
	assert.equal(pairing.password, "test-pass");

	const connect = await app.inject({
		method: "GET",
		url: `/auth/connect/${pairing.code}`,
		headers: remoteHeaders,
		remoteAddress,
	});
	assert.equal(connect.statusCode, 302);
	const cookie = cookieHeader(connect.headers["set-cookie"]);
	const paired = await app.inject({
		method: "GET",
		url: "/api/sessions",
		headers: { ...remoteHeaders, cookie },
		remoteAddress,
	});
	assert.equal(paired.statusCode, 200);

	const reused = await app.inject({
		method: "GET",
		url: `/auth/connect/${pairing.code}`,
		headers: remoteHeaders,
		remoteAddress,
	});
	assert.equal(reused.statusCode, 410);
});

test("remote access stays disabled and writes no credentials by default", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-remote-off-"));
	const previous = {
		ALLWEAVE_REMOTE: process.env.ALLWEAVE_REMOTE,
		ALLWEAVE_HOST: process.env.ALLWEAVE_HOST,
	};
	delete process.env.ALLWEAVE_REMOTE;
	delete process.env.ALLWEAVE_HOST;
	const { app, remote } = await createApp({ directory, roots: [directory], port: PORT, logger: false });
	t.after(async () => {
		await app.close();
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await rm(directory, { recursive: true, force: true });
	});
	assert.equal(remote.isEnabled(), false);
	assert.equal(existsSync(join(directory, "remote-access.json")), false);
	assert.equal(
		(
			await app.inject({
				method: "GET",
				url: "/api/sessions",
				headers: { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}` },
			})
		).statusCode,
		200,
	);
});
