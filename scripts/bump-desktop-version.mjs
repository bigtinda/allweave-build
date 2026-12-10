#!/usr/bin/env node
/**
 * Bump the desktop release version and keep the local Android fallback in sync.
 * The release workflow passes the version explicitly, so this is a convenience
 * for preparing a new tag; it does not publish anything.
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const kind = process.argv[2] ?? "patch";
if (!["patch", "minor", "major"].includes(kind)) throw new Error("Use patch, minor, or major");

const manifestPath = join(root, "..", "desktop", "desktop.json");
const manifestText = await readFile(manifestPath, "utf8");
const current = JSON.parse(manifestText).version;
const parts = String(current).split(".").map(Number);
if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
	throw new Error(`Invalid desktop version: ${current}`);
}
if (kind === "major") {
	parts[0] += 1;
	parts[1] = 0;
	parts[2] = 0;
} else if (kind === "minor") {
	parts[1] += 1;
	parts[2] = 0;
} else {
	parts[2] += 1;
}
const next = parts.join(".");
const versionCode = parts[0] * 10000 + parts[1] * 100 + parts[2];
await writeFile(manifestPath, manifestText.replace(/("version"\s*:\s*")[^"]+(")/u, `$1${next}$2`));

const gradlePath = join(root, "..", "apps", "mobile", "android", "app", "build.gradle");
const gradle = await readFile(gradlePath, "utf8");
await writeFile(
	gradlePath,
	gradle
		.replace(/(def allweaveVersion = System\.getenv\("ALLWEAVE_VERSION"\) \?: ")[^"]+(")/u, `$1${next}$2`)
		.replace(
			/(def allweaveVersionCode = \(System\.getenv\("ALLWEAVE_VERSION_CODE"\) \?: ")\d+("\)\.toInteger\(\))/u,
			`$1${versionCode}$2`,
		),
);
console.log(`Desktop version: ${current} -> ${next} (Android versionCode ${versionCode})`);
