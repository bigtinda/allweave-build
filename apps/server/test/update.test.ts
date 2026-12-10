import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assetPattern, UpdateChecker } from "../src/update.ts";

function newerVersion(): string {
	return "9.9.9";
}

function assetName(version: string): string {
	const candidates = [
		`AllWeaveBuild-${version}-windows-x64-setup.exe`,
		`AllWeaveBuild-${version}-linux-amd64.deb`,
		`AllWeaveBuild-${version}-linux-x86_64.rpm`,
	];
	const match = candidates.find((name) =>
		assetPattern(version, process.platform as NodeJS.Platform, process.arch).test(name),
	);
	assert.ok(match, `no test asset for ${process.platform}/${process.arch}`);
	return match;
}

function release(version: string, extra: Record<string, unknown> = {}): Response {
	return new Response(
		JSON.stringify({
			tag_name: `v${version}`,
			html_url: "https://example.com/release",
			body: "Release notes",
			assets: [
				{
					name: assetName(version),
					size: 11,
					browser_download_url: "https://example.com/package",
					digest: "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
				},
			],
			...extra,
		}),
		{ status: 200, headers: { "content-type": "application/json" } },
	);
}

test("assetPattern matches the package names produced by the release workflow", () => {
	assert.ok(assetPattern("1.2.3", "win32", "x64").test("AllWeaveBuild-1.2.3-windows-x64-setup.exe"));
	assert.ok(
		["AllWeaveBuild-1.2.3-linux-amd64.deb", "AllWeaveBuild-1.2.3-linux-x86_64.rpm"].some((name) =>
			assetPattern("1.2.3", "linux", "x64").test(name),
		),
	);
	assert.ok(
		["AllWeaveBuild-1.2.3-linux-arm64.deb", "AllWeaveBuild-1.2.3-linux-aarch64.rpm"].some((name) =>
			assetPattern("1.2.3", "linux", "arm64").test(name),
		),
	);
});

test("detects a newer GitHub release and selects this platform's asset", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-update-"));
	const checker = new UpdateChecker({
		directory,
		currentVersion: "1.0.0",
		fetchImpl: (async () => release(newerVersion())) as unknown as typeof fetch,
	});
	try {
		const status = await checker.check();
		assert.equal(status.available, true);
		assert.equal(status.latestVersion, newerVersion());
		assert.equal(status.downloadUrl, "https://example.com/release");
		assert.equal(status.asset?.name, assetName(newerVersion()));
		assert.equal(status.notes, "Release notes");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("does not offer the running or an older version", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-update-"));
	try {
		const same = new UpdateChecker({
			directory,
			currentVersion: "2.0.0",
			fetchImpl: (async () => release("2.0.0")) as unknown as typeof fetch,
		});
		assert.equal((await same.check()).available, false);
		const older = new UpdateChecker({
			directory,
			currentVersion: "2.0.0",
			fetchImpl: (async () => release("1.9.9")) as unknown as typeof fetch,
		});
		assert.equal((await older.check()).available, false);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("reports API failures without throwing", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-update-"));
	try {
		const failing = new UpdateChecker({
			directory,
			currentVersion: "1.0.0",
			fetchImpl: (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch,
		});
		const status = await failing.check();
		assert.equal(status.available, false);
		assert.match(status.message ?? "", /500/u);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("downloads the installer and verifies its SHA-256", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-update-"));
	const body = Buffer.from("hello world");
	const digest = createHash("sha256").update(body).digest("hex");
	const server = createServer((_request, response) => {
		response.setHeader("content-type", "application/octet-stream");
		response.end(body);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	try {
		const checker = new UpdateChecker({
			directory,
			currentVersion: "1.0.0",
			fetchImpl: (async (input: string | URL | Request) => {
				if (String(input).includes("/releases/latest")) {
					return release(newerVersion(), {
						assets: [
							{
								name: assetName(newerVersion()),
								size: body.length,
								browser_download_url: `http://127.0.0.1:${address.port}/package`,
								digest: `sha256:${digest}`,
							},
						],
					});
				}
				return new Response(body, { status: 200 });
			}) as unknown as typeof fetch,
		});
		const status = await checker.download();
		assert.equal(status.downloaded?.verified, true);
		assert.equal(await readFile(status.downloaded!.path, "utf8"), "hello world");
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await rm(directory, { recursive: true, force: true });
	}
});
