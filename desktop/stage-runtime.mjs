#!/usr/bin/env node
/**
 * Cross-platform equivalent of stage-runtime.ps1.
 *
 * The Windows delivery path remains desktop/build-installer.ps1. This script
 * exists so a Linux host can produce the same installer payload for artifact
 * verification when a Windows runner is unavailable. Keep the copy/exclusion
 * rules in sync with stage-runtime.ps1.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DESKTOP = join(ROOT, "desktop");
const args = process.argv.slice(2);
function argument(name, fallback) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : fallback;
}

const platform = argument("--platform", "win32");
if (platform !== "win32" && platform !== "linux") throw new Error(`Unsupported desktop platform: ${platform}`);
const output = resolve(argument("--output", join(DESKTOP, "dist")));
const staging = join(output, "installer-payload");
const runtime = join(staging, "runtime");
const electronDirectory = platform === "linux" ? "electron-linux" : "electron";
const executable = platform === "win32" ? "AllWeaveBuild.exe" : "AllWeaveBuild";
const binary = join(output, electronDirectory, `AllWeaveBuild-${platform}-x64`, executable);
const frontend = join(ROOT, "apps/web/dist/index.html");

const broadDirectories = new Set([
	".git",
	".cache",
	".vite",
	".turbo",
	".pytest_cache",
	"__pycache__",
	"node_modules",
	"coverage",
	".nyc_output",
	"playwright-report",
	"test-results",
	"tmp",
	"temp",
	"test",
	"tests",
	"testing",
	"__tests__",
	"__fixtures__",
	"fixtures",
	"spec",
	"specs",
]);
const dependencyDirectories = new Set([
	".git",
	".cache",
	".vite",
	"coverage",
	".nyc_output",
	"test",
	"tests",
	"__tests__",
	"__fixtures__",
	"fixtures",
]);
const workspaceExtraDirectories = new Set(["dist", "dist-chrome", "dist-firefox"]);
const excludedFilePatterns = [
	/\.(test|spec)\./u,
	/\.(log|tmp|temp|tsbuildinfo|cpuprofile|prof|map)$/u,
	/^npm-debug\.log/u,
	/^\.DS_Store$/u,
];
const dependencyFilePatterns = [
	/\.(test|spec)\./u,
	/\.(log|tmp|temp|tsbuildinfo|cpuprofile|prof|map)$/u,
	/^\.DS_Store$/u,
];
const artifactDirectories = new Set([
	"test",
	"tests",
	"testing",
	"__tests__",
	"__fixtures__",
	"fixtures",
	"spec",
	"specs",
	"coverage",
	".nyc_output",
	"playwright-report",
	"test-results",
	".cache",
	".vite",
]);

function fail(message) {
	throw new Error(message);
}

function fileSha256(path) {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function run(command, commandArgs, options = {}) {
	const result = spawnSync(command, commandArgs, { cwd: ROOT, encoding: "utf8", ...options });
	if (result.error) throw result.error;
	if (result.status !== 0 && !options.allowFailure) {
		const detail = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
		fail(`${command} ${commandArgs.join(" ")} failed${detail ? `:\n${detail}` : ""}`);
	}
	return result;
}

function isExcluded(source, dependency, sourceWorkspace) {
	const name = basename(source);
	let stat;
	try {
		stat = lstatSync(source);
	} catch {
		return true;
	}
	if (stat.isDirectory()) {
		if (dependency) return dependencyDirectories.has(name);
		if (broadDirectories.has(name)) return true;
		return sourceWorkspace && workspaceExtraDirectories.has(name);
	}
	const patterns = dependency ? dependencyFilePatterns : excludedFilePatterns;
	return patterns.some((pattern) => pattern.test(name));
}

async function copyTree(source, destination, options = {}) {
	if (!existsSync(source)) fail(`missing source: ${source}`);
	await mkdir(destination, { recursive: true });
	await cp(source, destination, {
		recursive: true,
		filter: (entry) => !isExcluded(entry, options.dependency === true, options.sourceWorkspace === true),
	});
}

function findNpmPackage() {
	const candidates = [
		process.env.ALLWEAVE_NPM_PACKAGE,
		join(dirname(process.execPath), "node_modules", "npm"),
		"/usr/lib/node_modules/npm",
		"/usr/local/lib/node_modules/npm",
	];
	const npmRoot = run("npm", ["root", "-g"], { allowFailure: true });
	if (npmRoot.status === 0) candidates.push(join(npmRoot.stdout.trim(), "npm"));
	for (const candidate of candidates) {
		if (candidate && existsSync(join(candidate, "bin/npm-cli.js"))) return candidate;
	}
	return fail("cannot locate the npm package; set ALLWEAVE_NPM_PACKAGE or pass --npm-package");
}

async function main() {
	if (!existsSync(frontend)) fail("built frontend is missing; run npm run build:web first");
	if (!existsSync(binary)) fail(`desktop executable missing at ${binary}; run node desktop/package-shell.mjs first`);

	await mkdir(output, { recursive: true });
	await rm(staging, { recursive: true, force: true });
	await mkdir(runtime, { recursive: true });

	await copyTree(dirname(binary), join(staging, "shell"));
	for (const file of ["package.json", "tsconfig.json", "tsconfig.base.json"]) {
		await cp(join(ROOT, file), join(runtime, file));
	}
	await cp(join(ROOT, "LICENSE"), join(staging, "LICENSE"));

	for (const path of ["apps/server/src", "apps/shared", "apps/web/dist", "packages", "scripts"]) {
		await copyTree(join(ROOT, path), join(runtime, path), { sourceWorkspace: path === "packages" });
	}
	await cp(join(ROOT, "apps/server/package.json"), join(runtime, "apps/server/package.json"));

	const npmPackage = argument("--npm-package") ?? findNpmPackage();
	const dependencyResult = run("npm", ["ls", "--parseable", "--omit=dev", "--all", "--workspace=@allweave/server"], {
		allowFailure: true,
	});
	if (dependencyResult.status !== 0) {
		const outputText = `${dependencyResult.stdout ?? ""}\n${dependencyResult.stderr ?? ""}`;
		const metadataProblems = outputText.split(/\r?\n/u).some((line) => /^npm error (extraneous|invalid):/u.test(line));
		if (dependencyResult.status !== 1 || !metadataProblems) {
			fail(`cannot resolve production dependencies:\n${outputText.trim().split(/\r?\n/u).slice(-8).join("\n")}`);
		}
		console.warn("npm ls reported extraneous or invalid packages; continuing with the resolved production tree.");
	}

	const workspaceNames = new Map();
	for (const manifest of [join(ROOT, "apps/server/package.json")]) {
		const pkg = JSON.parse(await readFile(manifest, "utf8"));
		if (pkg.name) workspaceNames.set(pkg.name, dirname(manifest));
	}
	const packagesDirectory = join(ROOT, "packages");
	for (const entry of readdirSync(packagesDirectory, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const manifest = join(packagesDirectory, entry.name, "package.json");
		if (!existsSync(manifest)) continue;
		const pkg = JSON.parse(await readFile(manifest, "utf8"));
		if (pkg.name) workspaceNames.set(pkg.name, dirname(manifest));
	}

	const copiedDependencies = new Set();
	for (const line of dependencyResult.stdout.split(/\r?\n/u)) {
		const source = line.trim();
		if (!source || !isAbsolute(source)) continue;
		const manifestPath = join(source, "package.json");
		if (!existsSync(manifestPath)) continue;
		const pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
		if (workspaceNames.has(pkg.name)) continue;
		if (!source.includes(`${sep}node_modules${sep}`) || copiedDependencies.has(source)) continue;
		const relativePath = relative(ROOT, source);
		if (relativePath.startsWith("..") || isAbsolute(relativePath)) fail(`dependency is outside the repository: ${source}`);
		await copyTree(source, join(runtime, relativePath), { dependency: true });
		copiedDependencies.add(source);
	}

	if (platform === "win32") {
		await writeFile(
			join(runtime, "npm.cmd"),
			[
				"@echo off",
				"setlocal",
				'set "ELECTRON_RUN_AS_NODE=1"',
				'"%~dp0..\\shell\\AllWeaveBuild.exe" "%~dp0node_modules\\npm\\bin\\npm-cli.js" %*',
				"exit /b %ERRORLEVEL%",
				"",
			].join("\r\n"),
		);
	} else {
		const npmLauncher = join(runtime, "npm");
		await writeFile(
			npmLauncher,
			[
				"#!/bin/sh",
				"set -eu",
				'DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
				'ELECTRON_RUN_AS_NODE=1 "$DIR/../shell/AllWeaveBuild" "$DIR/node_modules/npm/bin/npm-cli.js" "$@"',
				"",
			].join("\n"),
		);
		await chmod(npmLauncher, 0o755);
	}
	await copyTree(npmPackage, join(runtime, "node_modules/npm"), { dependency: true });

	await mkdir(join(staging, "workspaces"), { recursive: true });
	await writeFile(
		join(staging, "workspace-roots.txt"),
		[
			"# One authorized workspace folder per line. Relative paths use this folder.",
			"workspaces",
			"",
		].join("\n"),
	);
	await writeFile(
		join(staging, "README.txt"),
		[
			platform === "win32" ? "AllWeave Build - Windows desktop" : "AllWeave Build - Linux desktop",
			"",
			platform === "win32"
				? "Double-click shell/AllWeaveBuild.exe to open the desktop application. The program stores its sessions, model settings, and WebView data in the installation's data folder."
				: "Run ./AllWeaveBuild or shell/AllWeaveBuild to open the desktop application. The program stores its sessions, model settings, and WebView data in the package's data folder.",
			"",
			"By default, the workspaces folder is authorized. Add one existing folder path per line to workspace-roots.txt to allow other projects. Relative paths are resolved from this folder. Restart the application after editing the file.",
			"",
			"The application includes its Chromium desktop runtime.",
			"",
		].join("\n"),
	);

	const artifacts = [];
	const walk = (directory) => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const path = join(directory, entry.name);
			const name = entry.name;
			const artifact = entry.isDirectory()
				? artifactDirectories.has(name) ||
					name.startsWith(".model-generation-") ||
					(path.includes(`${sep}node_modules${sep}`) &&
						new Set(["test", "tests", "__tests__", "__fixtures__", "fixtures", "coverage", ".nyc_output", ".cache", ".vite"]).has(name))
				: /\.(test|spec)\./u.test(name) || /\.(log|tmp|temp|tsbuildinfo|cpuprofile|prof|map)$/u.test(name);
			if (artifact) artifacts.push(path);
			else if (entry.isDirectory()) walk(path);
		}
	};
	walk(staging);
	for (const path of artifacts.sort((a, b) => b.length - a.length)) await rm(path, { recursive: true, force: true });
	if (existsSync(join(staging, "data"))) fail(`refusing to package local data at ${join(staging, "data")}`);
	if (existsSync(join(runtime, platform === "win32" ? "node.exe" : "node"))) {
		fail("packaging contains a duplicate Node runtime");
	}
	for (const entry of readdirSync(join(runtime, "packages"), { withFileTypes: true })) {
		if (entry.isDirectory() && existsSync(join(runtime, "packages", entry.name, "dist"))) {
			fail(`source SDK package contains redundant compiled output: ${entry.name}`);
		}
	}

	const version = JSON.parse(await readFile(join(DESKTOP, "desktop.json"), "utf8")).version;
	await writeFile(join(staging, "version.txt"), `${version}\n`);
	if (platform === "linux") {
		await cp(join(DESKTOP, "icons", "icon-256.png"), join(staging, "shell", "icon.png"));
		const launcher = join(staging, "AllWeaveBuild");
		await writeFile(launcher, '#!/bin/sh\nexec "$(dirname "$0")/shell/AllWeaveBuild" "$@"\n');
		await chmod(launcher, 0o755);
		const vendor = join(staging, "vendor", "lightpanda");
		run(process.execPath, [
			join(ROOT, "scripts", "fetch-lightpanda.mjs"),
			"--platform",
			"linux",
			"--arch",
			"x64",
			"--out",
			vendor,
		]);
		await cp(join(ROOT, "tools", "lightpanda", "VERSION"), join(vendor, "VERSION"));
		await cp(join(ROOT, "tools", "lightpanda", "NOTICE.txt"), join(vendor, "NOTICE.txt"));
		await cp(join(ROOT, "tools", "lightpanda", "LICENSE-AGPL-3.0.txt"), join(vendor, "LICENSE-AGPL-3.0.txt"));
		const archive = join(output, `AllWeaveBuild-${version}-linux-x64.tar.gz`);
		run("tar", ["-czf", archive, "--transform", `s,^,AllWeaveBuild-${version}/,`, "-C", staging, "."]);
		const hash = fileSha256(archive);
		await writeFile(`${archive}.sha256`, `${hash}  ${basename(archive)}\n`);
		console.log(`Linux archive: ${archive}\nSHA256: ${hash}`);
	}
	console.log(
		`Installer payload staged: ${staging}\nIncluded ${workspaceNames.size} workspace packages and ${copiedDependencies.size} production dependency packages.\nExcluded ${artifacts.length} development/test artifact entries.`,
	);
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
