#!/usr/bin/env node
/**
 * Refresh site/releases.json from the latest GitHub Release.
 *
 * Pages calls this with GITHUB_TOKEN before uploading the site. A failure keeps
 * the previous snapshot so a temporary API error never breaks the download page.
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, "..", "site", "releases.json");
const repository = process.env.ALLWEAVE_REPOSITORY ?? "bigtinda/allweave-build";
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

const headers = {
	Accept: "application/vnd.github+json",
	"User-Agent": "allweave-site-release",
	"X-GitHub-Api-Version": "2022-11-28",
	...(token ? { Authorization: `Bearer ${token}` } : {}),
};

try {
	const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, { headers });
	if (!response.ok) throw new Error(`GitHub API ${response.status}: ${(await response.text()).slice(0, 200)}`);
	const release = await response.json();
	const snapshot = {
		tag_name: release.tag_name,
		published_at: release.published_at,
		html_url: release.html_url,
		assets: (release.assets ?? []).map((asset) => ({
			name: asset.name,
			browser_download_url: asset.browser_download_url,
			size: asset.size,
			digest: asset.digest ?? null,
			updated_at: asset.updated_at,
		})),
	};
	await writeFile(output, `${JSON.stringify(snapshot, null, 2)}\n`);
	console.log(`Updated site release snapshot: ${snapshot.tag_name} (${snapshot.assets.length} assets)`);
} catch (error) {
	console.warn(`Keeping the existing site release snapshot: ${error instanceof Error ? error.message : error}`);
	try {
		const previous = JSON.parse(await readFile(output, "utf8"));
		console.warn(`Current snapshot remains ${previous.tag_name}.`);
	} catch {
		console.warn("No previous release snapshot exists.");
	}
}
