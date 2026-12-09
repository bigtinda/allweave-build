import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BrowserPolicy, classifyBrowserHost } from "../src/browser-policy.ts";
import { HttpError } from "../src/security.ts";

test("classifies public, loopback, private and metadata hosts", () => {
	for (const host of ["127.0.0.1", "127.1.2.3", "localhost", "app.localhost", "::1", "0.0.0.0"]) {
		assert.equal(classifyBrowserHost(host), "loopback", host);
	}
	for (const host of [
		"10.0.0.5",
		"192.168.1.10",
		"172.16.4.2",
		"172.31.255.1",
		"100.64.0.1",
		"nas.local",
		"fd12::1",
	]) {
		assert.equal(classifyBrowserHost(host), "private", host);
	}
	for (const host of [
		"169.254.169.254",
		"100.100.100.200",
		"metadata.google.internal",
		"fe80::1",
		"[fd00:ec2::254]",
	]) {
		assert.equal(classifyBrowserHost(host), "metadata", host);
	}
	for (const host of ["example.com", "8.8.8.8", "172.32.0.1", "100.63.0.1"]) {
		assert.equal(classifyBrowserHost(host), "public", host);
	}
});

test("blocks loopback and private hosts until an explicit allow entry exists", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-browser-policy-"));
	const file = join(directory, "browser-hosts.json");
	try {
		const policy = await BrowserPolicy.load(file);
		assert.equal(policy.allows("example.com"), true);
		assert.equal(policy.allows("127.0.0.1"), false);
		assert.equal(policy.allows("192.168.1.2"), false);
		assert.equal(policy.blockReason("127.0.0.1"), "loopback");
		assert.equal(policy.blockReason("192.168.1.2"), "private");
		assert.equal(policy.blockReason("169.254.169.254"), "metadata");

		assert.deepEqual(await policy.allow("127.0.0.1"), ["127.0.0.1"]);
		assert.equal(policy.allows("127.0.0.1"), true);
		assert.equal(policy.allows("LOCALHOST"), false, "an allow entry does not widen to other hosts");

		await assert.rejects(
			() => policy.allow("169.254.169.254"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 403,
		);
		await assert.rejects(
			() => policy.allow("example.com/path"),
			(error: unknown) => error instanceof HttpError && error.statusCode === 400,
		);

		const reloaded = await BrowserPolicy.load(file);
		assert.deepEqual(reloaded.list(), ["127.0.0.1"], "the allow list survives a restart");
		assert.match(await readFile(file, "utf8"), /127\.0\.0\.1/u);

		assert.deepEqual(await reloaded.disallow("127.0.0.1"), []);
		assert.equal(reloaded.allows("127.0.0.1"), false);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
