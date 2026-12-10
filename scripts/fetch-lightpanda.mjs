#!/usr/bin/env node
/**
 * Download the pinned Lightpanda binary for one platform and verify its SHA-256.
 *
 * Lightpanda is AGPL-3.0. The binary is distributed unmodified next to the
 * matching source tag (tools/lightpanda/checksums.json records the source URL)
 * and with the license text in the package. Windows has no native build; the
 * desktop app uses Playwright with the system Edge there instead.
 */

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
function argument(name, fallback) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : fallback;
}

const platform = argument("--platform", process.platform);
const arch = argument("--arch", process.arch);
const output = resolve(argument("--out", join(root, "desktop", "dist", "lightpanda")));
const cache = join(root, "desktop", "dist", "lightpanda-cache");
const checksums = JSON.parse(await readFile(join(root, "tools", "lightpanda", "checksums.json"), "utf8"));
const key = `${platform}-${arch}`;
const asset = checksums.assets[key];
if (!asset) {
	console.log(`Lightpanda has no ${key} build; skipping (Windows and other unsupported targets use Edge).`);
	process.exit(0);
}

const version = checksums.version;
const download = `https://github.com/lightpanda-io/browser/releases/download/${version}/${asset.name}`;
const cached = join(cache, `${version}-${asset.name}`);
const target = join(output, platform === "win32" ? "lightpanda.exe" : "lightpanda");

async function digest(path) {
	const hash = createHash("sha256");
	hash.update(await readFile(path));
	return hash.digest("hex");
}

async function fetchTo(path) {
	const response = await fetch(download, { redirect: "follow", headers: { "user-agent": "allweave-build" } });
	if (!response.ok || !response.body) throw new Error(`Lightpanda download failed: ${response.status}`);
	await mkdir(dirname(path), { recursive: true });
	await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
}

async function ensureCached() {
	try {
		if ((await digest(cached)) === asset.sha256) return;
	} catch {
		// Missing or partial cache entry; download again.
	}
	await fetchTo(cached);
	if ((await digest(cached)) !== asset.sha256) throw new Error(`Checksum mismatch for ${asset.name}`);
}

await ensureCached();
await mkdir(output, { recursive: true });
await copyFile(cached, target);
await chmod(target, 0o755);
console.log(`Lightpanda ${version} (${key}) -> ${target}`);
