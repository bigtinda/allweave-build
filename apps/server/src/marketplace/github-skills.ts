import { posix } from "node:path";
import { z } from "zod";
import type { GithubSkillListing, GithubSkillSource } from "../../../shared/src/marketplace.ts";
import { HttpError } from "../security.ts";
import { safePackagePath } from "./archive.ts";
import { download, downloadJson, type MarketFetch } from "./network.ts";

const repoPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/u;
const treeSchema = z.object({
	truncated: z.boolean().optional(),
	tree: z.array(z.object({ path: z.string(), type: z.string(), mode: z.string(), size: z.number().optional() })),
});

export function githubRepository(input: string): string {
	const repository = input
		.trim()
		.replace(/^https:\/\/github\.com\//u, "")
		.replace(/\.git\/?$/u, "")
		.replace(/\/$/u, "");
	if (!repoPattern.test(repository)) throw new HttpError(400, "请输入 GitHub 的 owner/repository");
	return repository;
}

export async function githubSkills(
	fetcher: MarketFetch,
	repositoryInput: string,
	requestedRef?: string,
): Promise<GithubSkillListing> {
	const repository = githubRepository(repositoryInput);
	let ref = requestedRef?.trim();
	if (!ref) {
		const repo = z
			.object({ default_branch: z.string() })
			.parse(await downloadJson(`https://api.github.com/repos/${repository}`, fetcher));
		ref = repo.default_branch;
	}
	if (ref.length > 200 || /[\u0000-\u001f]/u.test(ref)) throw new HttpError(400, "无效的 Git 引用");
	const commit = z
		.object({ sha: z.string().regex(/^[a-f0-9]{40}$/u) })
		.parse(
			await downloadJson(`https://api.github.com/repos/${repository}/commits/${encodeURIComponent(ref)}`, fetcher),
		).sha;
	const tree = await skillTree(fetcher, repository, commit);
	const skills = tree.tree
		.filter((entry) => entry.type === "blob" && entry.mode === "100644" && posix.basename(entry.path) === "SKILL.md")
		.map((entry) => ({
			name:
				posix.basename(posix.dirname(entry.path)) === "."
					? repository.split("/")[1]
					: posix.basename(posix.dirname(entry.path)),
			path: posix.dirname(entry.path),
		}))
		.sort((left, right) => left.path.localeCompare(right.path));
	return { repository, ref, commit, skills };
}

async function skillTree(fetcher: MarketFetch, repository: string, commit: string) {
	const tree = treeSchema.parse(
		await downloadJson(`https://api.github.com/repos/${repository}/git/trees/${commit}?recursive=1`, fetcher),
	);
	if (tree.truncated) throw new HttpError(413, "GitHub 仓库目录过大，无法完整发现技能");
	return tree;
}

export async function downloadGithubSkill(
	fetcher: MarketFetch,
	source: GithubSkillSource,
	commit: string,
): Promise<Map<string, Buffer>> {
	const repository = githubRepository(source.repository);
	if (!/^[a-f0-9]{40}$/u.test(commit)) throw new HttpError(400, "必须使用精确的 GitHub 提交");
	const path = source.path === "." ? "" : safePackagePath(source.path);
	const tree = await skillTree(fetcher, repository, commit);
	const prefix = path ? `${path}/` : "";
	const entries = tree.tree.filter((entry) => entry.path.startsWith(prefix) && entry.type !== "tree");
	if (!entries.some((entry) => entry.path === `${prefix}SKILL.md`)) throw new HttpError(400, "技能目录没有 SKILL.md");
	if (entries.length > 300 || entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0) > 7 * 1024 * 1024) {
		throw new HttpError(413, "单个技能不能超过 300 个文件或 7 MB");
	}
	const files = new Map<string, Buffer>();
	let bytes = 0;
	let index = 0;
	await Promise.all(
		Array.from({ length: Math.min(4, entries.length) }, async () => {
			while (index < entries.length) {
				const entry = entries[index++];
				if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode))
					throw new HttpError(400, "技能不能包含链接或子模块");
				const relative = safePackagePath(entry.path.slice(prefix.length));
				if (relative.split("/").some((part) => /^\.env(?:\.|$)|^\.git$|^node_modules$/iu.test(part))) {
					throw new HttpError(400, "技能包含受保护的配置或依赖目录");
				}
				const content = await download(
					`https://raw.githubusercontent.com/${repository}/${commit}/${entry.path.split("/").map(encodeURIComponent).join("/")}`,
					fetcher,
					7 * 1024 * 1024,
				);
				bytes += content.length;
				if (bytes > 7 * 1024 * 1024) throw new HttpError(413, "技能文件总大小超过 7 MB");
				files.set(relative, content);
			}
		}),
	);
	// Preserve the repository license alongside a skill if it has no local copy.
	if (![...files.keys()].some((name) => /^licen[cs]e(?:\.|$)/iu.test(name))) {
		const license = tree.tree.find((entry) => entry.type === "blob" && /^[^/]*licen[cs]e[^/]*$/iu.test(entry.path));
		if (license && license.mode === "100644") {
			files.set(
				"REPOSITORY-LICENSE.txt",
				await download(
					`https://raw.githubusercontent.com/${repository}/${commit}/${encodeURIComponent(license.path)}`,
					fetcher,
					256 * 1024,
				),
			);
		}
	}
	return files;
}
