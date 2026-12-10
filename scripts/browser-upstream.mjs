#!/usr/bin/env node
/**
 * Track optional browser integrations:
 * - browser-use (PyPI, pinned in tools/browser-use/requirements.txt)
 * - Lightpanda (GitHub release, pinned in tools/lightpanda/VERSION)
 *
 * These are optional user-installed components; they are not bundled with the
 * product. A newer upstream version opens an issue so the preset and docs can
 * be updated and the next desktop release can include it.
 */

import { appendFile, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const markdownIndex = args.indexOf("--markdown");
const markdownPath = markdownIndex >= 0 ? args[markdownIndex + 1] : undefined;

function parseVersion(value) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(String(value).trim());
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

function compare(left, right) {
	const a = parseVersion(left);
	const b = parseVersion(right);
	if (!a || !b) return 0;
	for (let index = 0; index < 3; index++) {
		if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
	}
	return 0;
}

async function github(path) {
	const response = await fetch(`https://api.github.com${path}`, {
		headers: {
			Accept: "application/vnd.github+json",
			"User-Agent": "allweave-browser-upstream",
			...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
		},
	});
	if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status}`);
	return response.json();
}

async function main() {
	const browserUsePin = /browser-use==(\d+\.\d+\.\d+)/u.exec(
		await readFile(join(root, "..", "tools", "browser-use", "requirements.txt"), "utf8"),
	)?.[1];
	const presetPin = /browser-use==(\d+\.\d+\.\d+)/u.exec(
		await readFile(join(root, "..", "apps", "server", "src", "transport", "http", "mcp.routes.ts"), "utf8"),
	)?.[1];
	const lightpandaPin = (await readFile(join(root, "..", "tools", "lightpanda", "VERSION"), "utf8")).trim();
	if (!browserUsePin || !lightpandaPin) throw new Error("browser integration pins are missing");
	if (presetPin !== browserUsePin) {
		throw new Error(
			`browser-use preset ${presetPin ?? "missing"} does not match the pinned ${browserUsePin} in tools/browser-use/requirements.txt`,
		);
	}

	const [pypi, lightpandaRelease] = await Promise.all([
		fetch("https://pypi.org/pypi/browser-use/json").then((response) => {
			if (!response.ok) throw new Error(`PyPI: ${response.status}`);
			return response.json();
		}),
		github("/repos/lightpanda-io/browser/releases/latest"),
	]);
	const browserUseLatest = pypi.info.version;
	const lightpandaLatest = lightpandaRelease.tag_name;
	const updates = {
		"browser-use": {
			pinned: browserUsePin,
			latest: browserUseLatest,
			updateAvailable: compare(browserUseLatest, browserUsePin) > 0,
			url: "https://pypi.org/project/browser-use/",
		},
		lightpanda: {
			pinned: lightpandaPin,
			latest: lightpandaLatest,
			updateAvailable: compare(lightpandaLatest, lightpandaPin) > 0,
			url: "https://github.com/lightpanda-io/browser/releases",
		},
	};
	const report = { checkedAt: new Date().toISOString(), updates };

	if (flags.has("--json")) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		for (const [name, entry] of Object.entries(updates)) {
			console.log(`${name}: pinned ${entry.pinned}, latest ${entry.latest}, ${entry.updateAvailable ? "update available" : "current"}`);
		}
	}
	if (process.env.GITHUB_OUTPUT) {
		await appendFile(
			process.env.GITHUB_OUTPUT,
			[
				`browser_update_available=${Object.values(updates).some((entry) => entry.updateAvailable) ? "true" : "false"}`,
				`browser_use_pinned=${browserUsePin}`,
				`browser_use_latest=${browserUseLatest}`,
				`lightpanda_pinned=${lightpandaPin}`,
				`lightpanda_latest=${lightpandaLatest}`,
				"",
			].join("\n"),
		);
	}
	if (markdownPath) {
		const lines = ["## 可选浏览器组件上游更新", ""];
		for (const [name, entry] of Object.entries(updates)) {
			lines.push(
				`- ${name}: \`${entry.pinned}\` → \`${entry.latest}\` ${entry.updateAvailable ? "（需要更新）" : "（已是最新）"}`,
			);
		}
		if (Object.values(updates).some((entry) => entry.updateAvailable)) {
			lines.push(
				"",
				"### 跟进",
				"",
				"1. 阅读上游 release notes，确认 CLI/MCP 参数和许可证没有变化。",
				"2. 更新 `tools/browser-use/requirements.txt` 或 `tools/lightpanda/VERSION`，并同步服务端 MCP 预设里的 `browser-use==` 版本。",
				"3. 运行 `npm run check` 和相关测试，递增桌面版本并发布。",
				"",
				`Browser Use: ${updates["browser-use"].url}`,
				`Lightpanda: ${updates.lightpanda.url}`,
			);
		}
		lines.push("", "_由 browser-upstream workflow 自动创建或更新。_");
		await writeFile(isAbsolute(markdownPath) ? markdownPath : join(root, "..", markdownPath), `${lines.join("\n")}\n`);
	}
	if (flags.has("--fail-on-behind") && Object.values(updates).some((entry) => entry.updateAvailable)) return 2;
	return 0;
}

main()
	.then((code) => {
		process.exitCode = code;
	})
	.catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	});
