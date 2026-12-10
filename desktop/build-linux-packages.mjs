#!/usr/bin/env node
/**
 * Build the Linux .deb and .rpm packages from the staged payload.
 *
 * Uses nfpm (MIT) so no Ruby/fpm toolchain is needed. The package installs to
 * /opt/allweave-build, adds /usr/bin/allweave-build, a desktop entry and icon,
 * and keeps user data under $XDG_DATA_HOME/allweave-build through ALLWEAVE_HOME.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const desktop = join(root, "desktop");
const args = process.argv.slice(2);
function argument(name, fallback) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : fallback;
}

const nfpm = argument("--nfpm", process.env.NFPM || "nfpm");
const version = JSON.parse(await readFile(join(desktop, "desktop.json"), "utf8")).version;
const payload = join(desktop, "dist", "installer-payload");
const output = join(desktop, "dist");
const icon = join(desktop, "icons", "icon-256.png");
if (!existsSync(join(payload, "version.txt"))) throw new Error(`Missing staged payload: ${payload}`);
if (!existsSync(icon)) throw new Error(`Missing icon: ${icon}`);

const work = await mkdtemp(join(tmpdir(), "allweave-linux-pkg-"));
const launcher = join(work, "allweave-build");
await writeFile(
	launcher,
	`#!/bin/sh
export ALLWEAVE_HOME="\${ALLWEAVE_HOME:-\${XDG_DATA_HOME:-\$HOME/.local/share}/allweave-build}"
mkdir -p "$ALLWEAVE_HOME"
exec /opt/allweave-build/AllWeaveBuild "$@"
`,
	{ mode: 0o755 },
);
const desktopFile = join(work, "allweave-build.desktop");
await writeFile(
	desktopFile,
	`[Desktop Entry]
Type=Application
Name=Build
GenericName=AI 编程工作台
Comment=AllWeave Build 本地优先的 AI 编程工作台
Exec=/usr/bin/allweave-build %U
Icon=/usr/share/pixmaps/allweave-build.png
Terminal=false
Categories=Development;IDE;
Keywords=ai;agent;code;editor;
StartupWMClass=AllWeaveBuild
StartupNotify=true
`,
);
const postinstall = join(work, "postinstall.sh");
await writeFile(
	postinstall,
	`#!/bin/sh
update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || true
gtk-update-icon-cache -f -t /usr/share/icons/hicolor >/dev/null 2>&1 || true
`,
	{ mode: 0o755 },
);

const config = join(work, "nfpm.yaml");
await writeFile(
	config,
	`name: allweave-build
arch: amd64
platform: linux
version: ${version}
section: devel
priority: optional
maintainer: Build contributors
vendor: AllWeave Build
homepage: https://github.com/bigtinda/allweave-build
license: MIT
description: |
  AllWeave Build 本地优先的 AI 编程工作台，带内置 Pi 内核与无头浏览器。
contents:
  - src: ${payload}
    dst: /opt/allweave-build
    type: tree
  - src: ${launcher}
    dst: /usr/bin/allweave-build
    file_info:
      mode: 0755
  - src: ${desktopFile}
    dst: /usr/share/applications/allweave-build.desktop
  - src: ${icon}
    dst: /usr/share/icons/hicolor/256x256/apps/allweave-build.png
  - src: ${icon}
    dst: /usr/share/pixmaps/allweave-build.png
scripts:
  postinstall: ${postinstall}
`,
);

function run(format, target) {
	const result = spawnSync(nfpm, ["package", "--config", config, "--packager", format, "--target", target], {
		stdio: "inherit",
	});
	if (result.status !== 0) throw new Error(`nfpm ${format} failed (${result.status})`);
}

const deb = join(output, `AllWeaveBuild-${version}-linux-amd64.deb`);
const rpm = join(output, `AllWeaveBuild-${version}-linux-x86_64.rpm`);
run("deb", deb);
run("rpm", rpm);
for (const file of [deb, rpm]) {
	const hash = createHash("sha256").update(await readFile(file)).digest("hex");
	await writeFile(`${file}.sha256`, `${hash}  ${basename(file)}\n`);
	console.log(`${basename(file)} ${hash}`);
}
