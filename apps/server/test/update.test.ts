import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { UpdateChecker } from "../src/update.ts";
import { KERNEL_VERSION } from "../src/version.ts";

async function manifestServer(body: unknown, status = 200): Promise<{ url: string; close: () => Promise<void> }> {
	const server = createServer((_request, response) => {
		response.statusCode = status;
		response.setHeader("Content-Type", "application/json");
		response.end(typeof body === "string" ? body : JSON.stringify(body));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	return {
		url: `http://127.0.0.1:${address.port}/latest.json`,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

function newerVersion(): string {
	const [major, minor, patch] = KERNEL_VERSION.split(".").map(Number);
	return `${major}.${minor}.${patch + 1}`;
}

test("reports no update when the manifest is not configured", async () => {
	const status = await new UpdateChecker().check();
	assert.equal(status.configured, false);
	assert.equal(status.available, false);
	assert.equal(status.currentVersion, KERNEL_VERSION);
	assert.match(status.message ?? "未配置", /ALLWEAVE_UPDATE_MANIFEST_URL/u);
});

test("detects a newer version and keeps the download link", async () => {
	const fixture = await manifestServer({
		version: newerVersion(),
		url: "https://example.com/download",
		notes: "Fix things",
	});
	try {
		const status = await new UpdateChecker({ manifestUrl: fixture.url }).check();
		assert.equal(status.configured, true);
		assert.equal(status.available, true);
		assert.equal(status.latestVersion, newerVersion());
		assert.equal(status.downloadUrl, "https://example.com/download");
		assert.equal(status.notes, "Fix things");
	} finally {
		await fixture.close();
	}
});

test("does not offer an update for the running or an older version", async () => {
	const same = await manifestServer({ version: KERNEL_VERSION });
	const older = await manifestServer({ version: "0.1.0" });
	try {
		assert.equal((await new UpdateChecker({ manifestUrl: same.url }).check()).available, false);
		assert.equal((await new UpdateChecker({ manifestUrl: older.url }).check()).available, false);
	} finally {
		await same.close();
		await older.close();
	}
});

test("reports a malformed manifest or a failing endpoint without throwing", async () => {
	const malformed = await manifestServer({ version: "latest" });
	const broken = await manifestServer({ message: "nope" }, 500);
	try {
		const bad = await new UpdateChecker({ manifestUrl: malformed.url }).check();
		assert.equal(bad.available, false);
		assert.match(bad.message ?? "", /version/u);

		const failed = await new UpdateChecker({ manifestUrl: broken.url }).check();
		assert.equal(failed.available, false);
		assert.match(failed.message ?? "", /500/u);
	} finally {
		await malformed.close();
		await broken.close();
	}
});

test("caches the result until a forced check", async () => {
	let calls = 0;
	const fetchImpl = (async () => {
		calls += 1;
		return new Response(JSON.stringify({ version: newerVersion() }), { status: 200 });
	}) as unknown as typeof fetch;
	const checker = new UpdateChecker({ manifestUrl: "https://example.com/latest.json", fetchImpl });
	await checker.check();
	await checker.check();
	assert.equal(calls, 1, "a repeated check uses the cached status");
	await checker.check(true);
	assert.equal(calls, 2, "force bypasses the cache");
});
