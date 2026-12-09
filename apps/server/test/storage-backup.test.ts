import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { KernelSessionStore } from "../src/persistence/kernel-session-store.ts";
import { StorageManager } from "../src/storage.ts";

function fixture() {
	const directory = join(tmpdir(), `allweave-storage-${Date.now()}-${Math.random().toString(16).slice(2)}`);
	return {
		data: join(directory, "data"),
		agent: join(directory, "data", "agent"),
	};
}

test("creates a consistent backup of the database and managed directories", async () => {
	const { data, agent } = fixture();
	await mkdir(agent, { recursive: true });
	const store = new KernelSessionStore(data);
	const storage = new StorageManager(data, agent, store, { list: () => [] } as never);
	try {
		await writeFile(join(agent, "settings.json"), '{"defaultProvider":"demo"}');
		await writeFile(join(data, "browser-hosts.json"), '{"allowedHosts":["127.0.0.1"]}');
		await mkdir(join(data, "sessions"), { recursive: true });
		await writeFile(join(data, "sessions", "one.jsonl"), "{}\n");

		const entry = await storage.backup("nightly");
		assert.equal(entry.name, "nightly");
		assert.ok(entry.bytes > 0);

		const root = join(data, "backups", "nightly");
		const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8")) as {
			version: number;
			createdAt: string;
		};
		assert.equal(manifest.version, 1);
		assert.ok(manifest.createdAt);
		assert.ok(existsSync(join(root, "console.sqlite")), "the database is snapshotted");
		assert.equal(await readFile(join(root, "agent", "settings.json"), "utf8"), '{"defaultProvider":"demo"}');
		assert.equal(await readFile(join(root, "sessions", "one.jsonl"), "utf8"), "{}\n");

		assert.deepEqual(
			(await storage.backups()).map((backup) => backup.name),
			["nightly"],
		);
		await assert.rejects(() => storage.backup("nightly"), /已存在/u);

		await storage.deleteBackup("nightly");
		assert.deepEqual(await storage.backups(), []);
	} finally {
		store.close();
		await rm(join(data, ".."), { recursive: true, force: true });
	}
});

test("restore stages the database and replaces managed files", async () => {
	const { data, agent } = fixture();
	await mkdir(agent, { recursive: true });
	const store = new KernelSessionStore(data);
	const storage = new StorageManager(data, agent, store, { list: () => [] } as never);
	try {
		await writeFile(join(agent, "settings.json"), '{"defaultProvider":"old"}');
		await writeFile(join(data, "browser-hosts.json"), '{"allowedHosts":["old.local"]}');
		await storage.backup("point-in-time");

		await writeFile(join(agent, "settings.json"), '{"defaultProvider":"changed"}');
		await writeFile(join(data, "browser-hosts.json"), '{"allowedHosts":["changed.local"]}');

		const result = await storage.restore("point-in-time");
		assert.deepEqual(result, { restartRequired: true });
		assert.equal(await readFile(join(agent, "settings.json"), "utf8"), '{"defaultProvider":"old"}');
		assert.equal(await readFile(join(data, "browser-hosts.json"), "utf8"), '{"allowedHosts":["old.local"]}');
		assert.ok(existsSync(join(data, "console.sqlite.restore")), "the database restore waits for the next start");
		await assert.rejects(() => storage.restore("missing"), /不存在/u);
		await assert.rejects(() => storage.restore(".."), /无效/u);
	} finally {
		store.close();
		await rm(join(data, ".."), { recursive: true, force: true });
	}
});

test("a staged restore replaces the database on the next start", async () => {
	const { data } = fixture();
	await mkdir(data, { recursive: true });
	const first = new KernelSessionStore(data);
	first.close();
	await copyFile(join(data, "console.sqlite"), join(data, "console.sqlite.restore"));
	new KernelSessionStore(data).close();
	assert.equal(existsSync(join(data, "console.sqlite.restore")), false, "the staged database is consumed");
	const names = await readdir(data);
	assert.ok(
		names.some((name) => name.startsWith("console.sqlite.pre-restore-")),
		"the previous database is kept aside",
	);
	await rm(join(data, ".."), { recursive: true, force: true });
});
