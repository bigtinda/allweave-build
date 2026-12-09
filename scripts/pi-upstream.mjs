#!/usr/bin/env node
/**
 * Pi upstream kernel tracking.
 *
 * Keeps the vendored Pi source baseline honest and reports new upstream
 * releases. The vendor tree is a source snapshot only; it is not part of the
 * product workspace until the kernel integration is switched over.
 *
 * Commands:
 *   check   Compare the baseline with the latest upstream release and verify the vendor tree.
 *   verify  Recompute the vendor tree hash and compare it with the baseline.
 *   vendor  Refresh vendor/pi-main from an upstream tag or branch and rewrite the baseline.
 *
 * Only Node builtins are used so the script runs before dependencies are installed.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { appendFile, cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY = "earendil-works/pi";
const REPOSITORY_URL = `https://github.com/${REPOSITORY}.git`;
const BASELINE_PATH = join(ROOT, "docs/pi/pi-baseline.json");
const VENDOR_DIR = join(ROOT, "vendor/pi-main");
const FORMAT_VERSION = 1;

/** Paths copied from an upstream checkout. `apps/` holds prebuilt platform binaries and is excluded. */
const SCOPE_FILES = [
	".gitattributes",
	".gitignore",
	".npmrc",
	"AGENTS.md",
	"CONTRIBUTING.md",
	"LICENSE",
	"README.md",
	"SECURITY.md",
	"biome.json",
	"package-lock.json",
	"package.json",
	"pi-test.bat",
	"pi-test.ps1",
	"pi-test.sh",
	"test.sh",
	"tsconfig.base.json",
	"tsconfig.json",
	"vitest.base.ts",
];
const SCOPE_DIRECTORIES = [".github", ".pi", "docs", "packages", "scripts"];
const IGNORED_SCOPE_NAMES = new Set([
	".artifacts",
	".git",
	"coverage",
	"dist",
	"dist-chrome",
	"dist-firefox",
	"node_modules",
]);

function run(command, args, options = {}) {
	const result = spawnSync(command, args, {
		cwd: options.cwd,
		encoding: "utf8",
		stdio: options.stdio ?? "pipe",
	});
	if (result.error) throw result.error;
	if (result.status !== 0) {
		const detail = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
		throw new Error(`${command} ${args.join(" ")} failed${detail ? `:\n${detail}` : ""}`);
	}
	return options.stdio === "inherit" ? "" : (result.stdout ?? "").trim();
}

function parseArgs(argv) {
	const [command = "check", ...rest] = argv;
	const flags = new Set();
	const values = new Map();
	for (let index = 0; index < rest.length; index++) {
		const arg = rest[index];
		if (!arg.startsWith("--")) {
			flags.add(arg);
			continue;
		}
		const [name, inline] = arg.slice(2).split("=", 2);
		if (inline !== undefined) {
			values.set(name, inline);
			continue;
		}
		const next = rest[index + 1];
		if (next !== undefined && !next.startsWith("--")) {
			values.set(name, next);
			index++;
		} else {
			flags.add(name);
		}
	}
	return { command, flags, values };
}

function toPosix(path) {
	return path.split(sep).join("/");
}

function sha256(buffer) {
	return createHash("sha256").update(buffer).digest("hex");
}

function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"));
}

function formatBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
	return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

/** Hash every file under a directory in sorted path order: sha256(path + NUL + bytes + NUL). */
async function treeHash(directory) {
	const files = [];
	const walk = (current) => {
		for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
			a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
		)) {
			if (IGNORED_SCOPE_NAMES.has(entry.name)) continue;
			const path = join(current, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (entry.isFile()) files.push(path);
		}
	};
	walk(directory);
	const hash = createHash("sha256");
	let totalBytes = 0;
	for (const file of files) {
		const path = toPosix(relative(directory, file));
		const bytes = await readFile(file);
		hash.update(path);
		hash.update("\0");
		hash.update(bytes);
		hash.update("\0");
		totalBytes += bytes.byteLength;
	}
	return { algorithm: "sha256(path + NUL + file bytes + NUL for each relative path in sorted order)", fileCount: files.length, sha256: hash.digest("hex"), totalBytes };
}

function parseVersion(value) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(value.trim());
	if (!match) return undefined;
	return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] };
}

function compareVersions(left, right) {
	const a = parseVersion(left);
	const b = parseVersion(right);
	if (!a || !b) return 0;
	for (const key of ["major", "minor", "patch"]) {
		if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
	}
	if (a.prerelease === b.prerelease) return 0;
	if (a.prerelease === undefined) return 1;
	if (b.prerelease === undefined) return -1;
	return a.prerelease > b.prerelease ? 1 : -1;
}

function githubHeaders() {
	const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
	return {
		Accept: "application/vnd.github+json",
		"User-Agent": "allweave-build-pi-upstream",
		"X-GitHub-Api-Version": "2022-11-28",
		...(token ? { Authorization: `Bearer ${token}` } : {}),
	};
}

async function github(path) {
	const response = await fetch(`https://api.github.com${path}`, { headers: githubHeaders() });
	if (!response.ok) {
		const body = await response.text();
		throw new Error(`GitHub API ${path} failed: ${response.status} ${body.slice(0, 300)}`);
	}
	return response.json();
}

function loadBaseline() {
	if (!existsSync(BASELINE_PATH)) throw new Error(`missing baseline: ${toPosix(relative(ROOT, BASELINE_PATH))}`);
	return readJson(BASELINE_PATH);
}

async function verifyVendor(baseline) {
	if (!existsSync(VENDOR_DIR)) return { ok: false, reason: `missing vendor directory: ${toPosix(relative(ROOT, VENDOR_DIR))}` };
	const actual = await treeHash(VENDOR_DIR);
	const expected = baseline.source?.treeHash;
	const ok =
		expected?.sha256 === actual.sha256 &&
		expected?.fileCount === actual.fileCount &&
		expected?.totalBytes === actual.totalBytes;
	return {
		ok,
		reason: ok
			? undefined
			: `vendor tree mismatch (expected ${expected?.fileCount} files/${expected?.sha256}, actual ${actual.fileCount} files/${actual.sha256})`,
		actual,
	};
}

/** The live runtime must declare and install the same Pi version as the vendored baseline. */
function verifyRuntime(baseline) {
	const expected = baseline.source?.kernelPackage?.version;
	let declared;
	let declaredAi;
	let installed;
	try {
		const manifest = readJson(join(ROOT, "packages/kernel/package.json"));
		declared = manifest.dependencies?.["@earendil-works/pi-agent-core"];
		declaredAi = manifest.dependencies?.["@earendil-works/pi-ai"];
		const installedManifest = join(ROOT, "node_modules/@earendil-works/pi-agent-core/package.json");
		if (existsSync(installedManifest)) installed = readJson(installedManifest).version;
	} catch (error) {
		return { ok: false, expected, reason: error instanceof Error ? error.message : String(error) };
	}
	const ok =
		typeof expected === "string" &&
		declared === expected &&
		declaredAi === expected &&
		(installed === undefined || installed === expected);
	const reason = ok
		? undefined
		: `runtime Pi version mismatch (baseline ${expected}, declared ${declared}/${declaredAi}, installed ${installed ?? "not installed"})`;
	return { ok, expected, declared, declaredAi, installed, reason };
}

async function readPackageVersions(checkout) {
	const packagesDirectory = join(checkout, "packages");
	const packages = [];
	for (const entry of readdirSync(packagesDirectory, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const manifestPath = join(packagesDirectory, entry.name, "package.json");
		if (!existsSync(manifestPath)) continue;
		const manifest = readJson(manifestPath);
		if (typeof manifest.name === "string" && typeof manifest.version === "string") {
			packages.push({ name: manifest.name, version: manifest.version });
		}
	}
	packages.sort((a, b) => a.name.localeCompare(b.name));
	return packages;
}

function filterScope(source) {
	const base = source.split(sep).pop() ?? source;
	return !IGNORED_SCOPE_NAMES.has(base);
}

async function vendor(ref) {
	if (!ref) throw new Error("vendor requires --ref <tag-or-branch>");
	const checkout = await mkdtemp(join(tmpdir(), "allweave-pi-vendor-"));
	try {
		console.log(`Cloning ${REPOSITORY}@${ref}...`);
		run("git", ["clone", "--depth", "1", "--single-branch", "--branch", ref, REPOSITORY_URL, checkout], {
			stdio: "inherit",
		});
		const commit = run("git", ["rev-parse", "HEAD"], { cwd: checkout });
		const commitDate = run("git", ["show", "-s", "--format=%cI", "HEAD"], { cwd: checkout });
		let tag = ref;
		try {
			tag = run("git", ["describe", "--tags", "--exact-match", "HEAD"], { cwd: checkout });
		} catch {
			// A branch or untagged commit keeps the requested ref as the baseline label.
		}
		const rootPackage = readJson(join(checkout, "package.json"));
		const packages = await readPackageVersions(checkout);
		const kernelManifest = readJson(join(checkout, "packages/agent/package.json"));
		const engine = rootPackage.engines?.node ?? kernelManifest.engines?.node ?? ">=22.19.0";
		const packageLock = readJson(join(checkout, "package-lock.json"));
		const packageLockSha256 = sha256(await readFile(join(checkout, "package-lock.json"), "utf8"));

		await rm(VENDOR_DIR, { recursive: true, force: true });
		await mkdir(VENDOR_DIR, { recursive: true });
		for (const file of SCOPE_FILES) {
			const source = join(checkout, file);
			if (!existsSync(source)) continue;
			await cp(source, join(VENDOR_DIR, file));
		}
		for (const directory of SCOPE_DIRECTORIES) {
			const source = join(checkout, directory);
			if (!existsSync(source)) continue;
			await cp(source, join(VENDOR_DIR, directory), { recursive: true, filter: filterScope });
		}

		const hashed = await treeHash(VENDOR_DIR);
		const baseline = {
			formatVersion: FORMAT_VERSION,
			generatedAt: new Date().toISOString(),
			generatedBy: { node: process.version },
			source: {
				repository: `git+https://github.com/${REPOSITORY}.git`,
				release: { tag, commit, commitDate },
				rootPackage: { name: rootPackage.name, version: rootPackage.version },
				kernelPackage: packages.find((pkg) => pkg.name === "@earendil-works/pi-agent-core"),
				nodeEngine: engine ?? ">=22.19.0",
				packageCount: packages.length,
				packages,
				packageLockSha256,
				packageLockLockfileVersion: packageLock.lockfileVersion,
				scope: { files: SCOPE_FILES, directories: SCOPE_DIRECTORIES, excluded: ["apps"] },
				treeHash: hashed,
			},
		};
		await mkdir(dirname(BASELINE_PATH), { recursive: true });
		await writeFile(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
		console.log(`Vendored ${hashed.fileCount} files (${formatBytes(hashed.totalBytes)}) at ${commit}.`);
		console.log(`Wrote ${toPosix(relative(ROOT, BASELINE_PATH))}.`);
	} finally {
		await rm(checkout, { recursive: true, force: true });
	}
}

function markdownReport(report) {
	const lines = [
		`## Pi 上游内核更新`,
		"",
		`- 当前基线：\`${report.baseline.tag}\`（${report.baseline.commit.slice(0, 12)}，${report.baseline.commitDate}）`,
		`- 内核包：\`${report.baseline.kernelPackage?.name ?? "unknown"}@${report.baseline.kernelPackage?.version ?? "unknown"}\``,
		`- 最新发布：\`${report.latest.tag}\`（${report.latest.publishedAt}）`,
		`- 上游 main：\`${report.main.commit.slice(0, 12)}\`（${report.main.date}）`,
		"",
		`**状态：${report.updateAvailable ? "有新版本，需要跟进" : "已是最新，无需处理"}**`,
		"",
	];
	if (report.updateAvailable) {
		lines.push(
			"### 跟进步骤",
			"",
			"1. 阅读上游 release notes，确认内核/协议破坏性变更。",
			`2. 在仓库根目录执行 \`npm run pi:vendor -- --ref ${report.latest.tag}\`。`,
			"3. 重新安装依赖并运行 `npm run check` 与 `./test.sh`。",
			"4. 若内核运行时已接入，补充针对流式、工具调用、压缩和中断的回归验证。",
			"5. 在 `docs/PI-UPSTREAM.md` 记录版本、提交和验证结果。",
			"",
			`Release: https://github.com/${REPOSITORY}/releases/tag/${report.latest.tag}`,
		);
	}
	if (!report.vendor.ok) {
		lines.push("", `> vendor 校验失败：${report.vendor.reason}`);
	}
	if (!report.runtime.ok) {
		lines.push("", `> 运行时版本与基线不一致：${report.runtime.reason}`);
	}
	lines.push("", "_该 issue 由 pi-upstream workflow 自动创建或更新。_");
	return `${lines.join("\n")}\n`;
}

async function check(flags, values) {
	const baseline = loadBaseline();
	const vendor = await verifyVendor(baseline);
	const runtime = verifyRuntime(baseline);
	const [release, main] = await Promise.all([
		github(`/repos/${REPOSITORY}/releases/latest`),
		github(`/repos/${REPOSITORY}/commits/main`),
	]);
	const latest = {
		tag: release.tag_name,
		publishedAt: release.published_at,
		url: release.html_url,
	};
	const mainHead = {
		commit: main.sha,
		date: main.commit.committer.date,
		url: main.html_url,
	};
	const updateAvailable = compareVersions(latest.tag, baseline.source.release.tag) > 0;
	const report = {
		repository: REPOSITORY,
		baseline: {
			tag: baseline.source.release.tag,
			commit: baseline.source.release.commit,
			commitDate: baseline.source.release.commitDate,
			kernelPackage: baseline.source.kernelPackage,
		},
		latest,
		main: mainHead,
		updateAvailable,
		mainAheadOfBaseline: mainHead.commit !== baseline.source.release.commit,
		vendor,
		runtime,
	};

	if (flags.has("json")) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log("Pi 内核上游跟进");
		console.log(`  仓库:      ${REPOSITORY}`);
		console.log(`  基线:      ${report.baseline.tag} (${report.baseline.commit.slice(0, 12)}, ${report.baseline.commitDate})`);
		if (report.baseline.kernelPackage) {
			console.log(`  内核包:    ${report.baseline.kernelPackage.name}@${report.baseline.kernelPackage.version}`);
		}
		console.log(`  最新发布:  ${latest.tag} (${latest.publishedAt})`);
		console.log(`  上游 main: ${mainHead.commit.slice(0, 12)} (${mainHead.date})`);
		console.log(`  状态:      ${updateAvailable ? "有新版本，需要跟进" : "已是最新"}`);
		console.log(
			`  vendor:    ${vendor.actual?.fileCount ?? 0} 个文件, ${formatBytes(vendor.actual?.totalBytes ?? 0)}, ${vendor.ok ? "校验通过" : "校验失败"}`,
		);
		console.log(
			`  运行时:    pi-agent-core ${runtime.declared ?? "未声明"} / pi-ai ${runtime.declaredAi ?? "未声明"}${runtime.installed ? ` / 已安装 ${runtime.installed}` : ""}，${runtime.ok ? "与基线一致" : "与基线不一致"}`,
		);
		if (!vendor.ok) console.error(`  vendor 错误: ${vendor.reason}`);
		if (!runtime.ok) console.error(`  运行时错误: ${runtime.reason}`);
	}

	const githubOutput = process.env.GITHUB_OUTPUT;
	if (githubOutput) {
		await appendFile(
			githubOutput,
			[
				`update_available=${updateAvailable ? "true" : "false"}`,
				`baseline_tag=${report.baseline.tag}`,
				`latest_tag=${latest.tag}`,
				`latest_url=${latest.url}`,
				`vendor_ok=${vendor.ok ? "true" : "false"}`,
				`runtime_ok=${runtime.ok ? "true" : "false"}`,
				"",
			].join("\n"),
		);
	}
	const markdownPath = values.get("markdown");
	if (markdownPath) await writeFile(resolve(ROOT, markdownPath), markdownReport(report));

	if (!vendor.ok || !runtime.ok) return 1;
	if (flags.has("fail-on-behind") && updateAvailable) return 2;
	return 0;
}

async function verify() {
	const baseline = loadBaseline();
	const vendor = await verifyVendor(baseline);
	const runtime = verifyRuntime(baseline);
	if (!vendor.ok) console.error(`Pi vendor tree verification failed: ${vendor.reason}`);
	if (!runtime.ok) console.error(`Pi runtime version verification failed: ${runtime.reason}`);
	if (!vendor.ok || !runtime.ok) return 1;
	console.log(
		`Pi vendor tree verified: ${vendor.actual.fileCount} files, ${formatBytes(vendor.actual.totalBytes)}, ${vendor.actual.sha256}.`,
	);
	console.log(`Pi runtime verified: pi-agent-core ${runtime.declared}, pi-ai ${runtime.declaredAi}.`);
	return 0;
}

function usage() {
	console.log(`Usage: node scripts/pi-upstream.mjs <command> [options]

Commands:
  check                 Compare the baseline with the latest upstream release and verify the vendor tree
  verify                Verify the vendored source tree hash and the pinned runtime versions
  vendor --ref <ref>    Refresh vendor/pi-main from an upstream tag or branch and rewrite the baseline

Options for check:
  --json                Print a machine-readable report
  --fail-on-behind      Exit with status 2 when a newer release is available
  --markdown <path>     Write an issue-ready Markdown report to <path>
`);
}

async function main() {
	const { command, flags, values } = parseArgs(process.argv.slice(2));
	if (flags.has("help") || flags.has("h")) {
		usage();
		return 0;
	}
	switch (command) {
		case "check":
			return check(flags, values);
		case "verify":
			return verify();
		case "vendor":
			await vendor(values.get("ref"));
			return 0;
		default:
			usage();
			return 1;
	}
}

try {
	process.exitCode = await main();
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
