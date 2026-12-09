import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseResourceMetadata } from "@allweave/kernel";
import type { McpServerConfig } from "@allweave/kernel-adapters";
import { z } from "zod";
import type { GithubSkillSource, MarketInstallation, MarketPreview } from "../../../shared/src/marketplace.ts";
import { hashMcpServers } from "../mcp-trust.ts";
import { contained, HttpError } from "../security.ts";
import { safePackagePath } from "./archive.ts";
import { inspectBundle } from "./bundles.ts";
import { downloadGithubSkill, githubSkills } from "./github-skills.ts";
import type { MarketFetch } from "./network.ts";
import { registryConfiguration, registryServer, searchRegistry } from "./registry.ts";

interface StoredInstallation extends MarketInstallation {
	directory?: string;
	configHash?: string;
}
interface PendingInstallation {
	view: MarketPreview;
	expires: number;
	files?: Map<string, Buffer>;
	build?: (values: Record<string, string | number | boolean>, directory: string) => McpServerConfig;
}
interface InstallState {
	version: 1;
	installed: StoredInstallation[];
}

const stateSchema: z.ZodType<InstallState> = z.object({
	version: z.literal(1),
	installed: z.array(
		z
			.object({
				id: z.string().regex(/^market-[a-f0-9]{20}$/u),
				name: z.string(),
				description: z.string(),
				version: z.string(),
				kind: z.enum(["mcp", "skill"]),
				enabled: z.boolean(),
				installedAt: z.string(),
				source: z.discriminatedUnion("kind", [
					z.object({ kind: z.literal("registry"), name: z.string(), version: z.string(), target: z.string() }),
					z.object({
						kind: z.literal("github"),
						repository: z.string(),
						ref: z.string().optional(),
						path: z.string(),
						commit: z.string().regex(/^[a-f0-9]{40}$/u),
					}),
					z.object({ kind: z.literal("bundle"), name: z.string(), version: z.string() }),
				]),
				serverName: z.string().optional(),
				directory: z.string().optional(),
				configHash: z
					.string()
					.regex(/^[a-f0-9]{64}$/u)
					.optional(),
			})
			.refine((entry) =>
				entry.kind === "skill"
					? entry.source.kind === "github" && !!entry.directory && !entry.serverName
					: entry.source.kind !== "github" && entry.serverName === entry.id && !!entry.configHash,
			),
	),
});

async function readJson(path: string, missing: unknown): Promise<unknown> {
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return missing;
		throw error;
	}
	try {
		return JSON.parse(text);
	} catch {
		throw new HttpError(409, `配置文件损坏，未覆盖：${path}`);
	}
}

async function writeJson(path: string, data: unknown): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
		await rename(temporary, path);
	} finally {
		await rm(temporary, { force: true });
	}
}

/** Product-level discovery and installation. No remote code runs during preview or installation. */
export class PluginMarketplace {
	readonly agentDirectory: string;
	private readonly root: string;
	private readonly fetcher: MarketFetch;
	private readonly pending = new Map<string, PendingInstallation>();
	private mutation: Promise<unknown> = Promise.resolve();

	constructor(directory: string, agentDirectory: string, fetcher: MarketFetch = fetch) {
		this.root = resolve(directory, "marketplace");
		this.agentDirectory = resolve(agentDirectory);
		this.fetcher = fetcher;
	}

	searchRegistry(search?: string, cursor?: string) {
		return searchRegistry(this.fetcher, search, cursor);
	}
	githubSkills(repository: string, ref?: string) {
		return githubSkills(this.fetcher, repository, ref);
	}

	async previewRegistry(name: string, version: string, target: string): Promise<MarketPreview> {
		const server = await registryServer(this.fetcher, name, version);
		const config = registryConfiguration(server, target);
		return this.remember(
			{
				name: server.title ?? server.name,
				description: server.description,
				kind: "mcp",
				version: server.version,
				source: { kind: "registry", name: server.name, version: server.version, target },
				fields: config.fields,
				command: config.command,
				args: config.args,
				url: config.url,
			},
			undefined,
			config.build,
		);
	}

	async previewGithub(source: GithubSkillSource, commit?: string): Promise<MarketPreview> {
		const listing = await githubSkills(this.fetcher, source.repository, source.ref);
		if (commit && commit !== listing.commit) throw new HttpError(409, "仓库已更新，请重新浏览并确认提交");
		if (!listing.skills.some((skill) => skill.path === source.path)) throw new HttpError(404, "找不到所选技能");
		const files = await downloadGithubSkill(
			this.fetcher,
			{ ...source, repository: listing.repository },
			listing.commit,
		);
		const text = files.get("SKILL.md")?.toString("utf8") ?? "";
		const metadata = parseResourceMetadata(text);
		const name =
			metadata.name ||
			(source.path === "." ? listing.repository.split("/")[1] : source.path.split("/").at(-1)) ||
			listing.repository;
		return this.remember(
			{
				name,
				description: metadata.description || "GitHub 技能",
				kind: "skill",
				version: listing.commit,
				source: {
					...source,
					kind: "github",
					repository: listing.repository,
					ref: listing.ref,
					commit: listing.commit,
				},
				fields: [],
				files: files.size,
				readme: text.slice(0, 48_000),
				license: files.has("REPOSITORY-LICENSE.txt") ? "随包保留仓库许可证" : undefined,
			},
			files,
		);
	}

	previewBundle(bytes: Buffer): MarketPreview {
		const bundle = inspectBundle(bytes);
		return this.remember(
			{
				name: bundle.manifest.display_name ?? bundle.manifest.name,
				description: bundle.manifest.description,
				kind: "mcp",
				version: bundle.manifest.version,
				source: { kind: "bundle", name: bundle.manifest.name, version: bundle.manifest.version },
				fields: bundle.fields,
				command: bundle.command,
				args: bundle.args,
				files: bundle.files.size,
				license: bundle.manifest.license,
			},
			bundle.files,
			bundle.build,
		);
	}

	async list(): Promise<MarketInstallation[]> {
		const state = await this.state();
		return state.installed.map(({ directory: _directory, configHash: _hash, ...view }) => view);
	}

	async install(token: string, values: Record<string, string | number | boolean>): Promise<MarketInstallation> {
		return this.serialize(async () => {
			this.expirePreviews();
			const pending = this.pending.get(token);
			if (!pending) throw new HttpError(410, "安装预览已过期，请重新预览");
			const { view, files } = pending;
			for (const field of view.fields) {
				const value = values[field.key] ?? field.default;
				if (field.required && (value === undefined || value === ""))
					throw new HttpError(400, `请填写 ${field.label}`);
				if (value !== undefined && typeof value !== field.type) throw new HttpError(400, `${field.label} 类型错误`);
				if (field.choices?.length && value !== undefined && !field.choices.includes(String(value)))
					throw new HttpError(400, `${field.label} 不在允许的选项中`);
			}
			const source = view.source;
			const identity =
				source.kind === "github" ? `github:${source.repository}:${source.path}` : `${source.kind}:${source.name}`;
			const id = `market-${createHash("sha256").update(identity).digest("hex").slice(0, 20)}`;
			const state = await this.state();
			const previous = state.installed.find((entry) => entry.id === id);
			const enabled = previous?.enabled ?? true;
			const parent =
				view.kind === "skill"
					? join(this.agentDirectory, enabled ? "skills" : "disabled-skills")
					: join(this.root, "bundles");
			const destination = join(parent, id);
			await this.ensureDirectory(parent);
			const stagingParent =
				view.kind === "skill" ? join(this.agentDirectory, "marketplace-staging") : join(this.root, "staging");
			await this.ensureDirectory(stagingParent);
			const stage = join(stagingParent, randomUUID());
			const backup = join(
				view.kind === "skill" ? this.agentDirectory : this.root,
				"marketplace-backups",
				randomUUID(),
			);
			const configFile = join(this.agentDirectory, "mcp.json");
			const config = await this.mcpConfig();
			const originalConfig = structuredClone(config);
			if (previous?.serverName) this.verifyConfiguration(previous, config.mcpServers[previous.serverName]);
			if (!previous && config.mcpServers[id]) throw new HttpError(409, "同名 MCP 配置已存在，未覆盖");
			let backedUp = false;
			let placed = false;
			let configWritten = false;
			try {
				if (files) {
					await mkdir(stage);
					const names = new Set<string>();
					for (const [path, contents] of files) {
						const safe = safePackagePath(path);
						if (names.has(safe.toLowerCase())) throw new HttpError(400, "插件包含重复文件");
						names.add(safe.toLowerCase());
						const target = resolve(stage, safe);
						if (!contained(stage, target)) throw new HttpError(400, "插件路径越界");
						await mkdir(dirname(target), { recursive: true });
						await writeFile(target, contents, { flag: "wx", mode: 0o600 });
					}
					const current = previous?.directory;
					if (current) {
						await this.verifyOwnedDirectory(current);
						await mkdir(dirname(backup), { recursive: true });
						await rename(current, backup);
						backedUp = true;
					} else if (await lstat(destination).catch(() => undefined))
						throw new HttpError(409, "插件目标目录已存在，未覆盖");
					await rename(stage, destination);
					placed = true;
				}
				const serverConfig = pending.build?.(values, destination);
				if (serverConfig) serverConfig.enabled = enabled;
				if (serverConfig) config.mcpServers[id] = serverConfig;
				const installed: StoredInstallation = {
					id,
					name: view.name,
					description: view.description,
					version: view.version,
					kind: view.kind,
					enabled,
					installedAt: new Date().toISOString(),
					source: view.source,
					...(serverConfig ? { serverName: id, configHash: hashMcpServers({ config: serverConfig }) } : {}),
					...(files ? { directory: destination } : {}),
				};
				if (serverConfig) {
					await writeJson(configFile, config);
					configWritten = true;
				}
				state.installed = [...state.installed.filter((entry) => entry.id !== id), installed];
				await writeJson(join(this.root, "installed.json"), state);
				this.pending.delete(token);
				return (await this.list()).find((entry) => entry.id === id)!;
			} catch (error) {
				if (configWritten) await writeJson(configFile, originalConfig);
				if (placed) await this.removeOwned(destination);
				if (backedUp && previous?.directory) await rename(backup, previous.directory);
				throw error;
			} finally {
				await rm(stage, { recursive: true, force: true });
				// Previous releases are retained outside discovery for recovery.
			}
		});
	}

	async setEnabled(id: string, enabled: boolean): Promise<MarketInstallation[]> {
		return this.serialize(async () => {
			const state = await this.state();
			const entry = state.installed.find((item) => item.id === id);
			if (!entry) throw new HttpError(404, "插件未安装");
			if (entry.enabled === enabled) return this.list();
			let originalConfig: Awaited<ReturnType<PluginMarketplace["mcpConfig"]>> | undefined;
			const originalDirectory = entry.directory;
			try {
				if (entry.serverName) {
					const config = await this.mcpConfig();
					this.verifyConfiguration(entry, config.mcpServers[entry.serverName]);
					originalConfig = structuredClone(config);
					config.mcpServers[entry.serverName].enabled = enabled;
					entry.configHash = hashMcpServers({ config: config.mcpServers[entry.serverName] });
					await writeJson(join(this.agentDirectory, "mcp.json"), config);
				} else if (entry.directory) {
					await this.verifyOwnedDirectory(entry.directory);
					const parent = join(this.agentDirectory, enabled ? "skills" : "disabled-skills");
					await this.ensureDirectory(parent);
					const target = join(parent, id);
					if (await lstat(target).catch(() => undefined)) throw new HttpError(409, "目标目录已存在");
					await rename(entry.directory, target);
					entry.directory = target;
				}
				entry.enabled = enabled;
				await writeJson(join(this.root, "installed.json"), state);
			} catch (error) {
				if (originalConfig) await writeJson(join(this.agentDirectory, "mcp.json"), originalConfig);
				if (originalDirectory && entry.directory && originalDirectory !== entry.directory)
					await rename(entry.directory, originalDirectory);
				throw error;
			}
			return this.list();
		});
	}

	async uninstall(id: string): Promise<MarketInstallation[]> {
		return this.serialize(async () => {
			const state = await this.state();
			const entry = state.installed.find((item) => item.id === id);
			if (!entry) throw new HttpError(404, "插件未安装");
			if (entry.directory) await this.verifyOwnedDirectory(entry.directory);
			let originalConfig: Awaited<ReturnType<PluginMarketplace["mcpConfig"]>> | undefined;
			let archive: string | undefined;
			try {
				if (entry.serverName) {
					const config = await this.mcpConfig();
					this.verifyConfiguration(entry, config.mcpServers[entry.serverName]);
					originalConfig = structuredClone(config);
					delete config.mcpServers[entry.serverName];
					await writeJson(join(this.agentDirectory, "mcp.json"), config);
				}
				if (entry.directory) {
					const target = join(
						entry.kind === "skill" ? this.agentDirectory : this.root,
						"marketplace-backups",
						randomUUID(),
					);
					await this.ensureDirectory(dirname(target));
					await rename(entry.directory, target);
					archive = target;
				}
				state.installed = state.installed.filter((item) => item.id !== id);
				await writeJson(join(this.root, "installed.json"), state);
			} catch (error) {
				if (originalConfig) await writeJson(join(this.agentDirectory, "mcp.json"), originalConfig);
				if (archive && entry.directory) await rename(archive, entry.directory);
				throw error;
			}
			return this.list();
		});
	}

	async updatePreview(id: string): Promise<{ available: boolean; preview?: MarketPreview }> {
		const entry = (await this.list()).find((item) => item.id === id);
		if (!entry) throw new HttpError(404, "插件未安装");
		if (entry.source.kind === "bundle") throw new HttpError(400, "本地包请导入新版本后更新");
		const preview =
			entry.source.kind === "github"
				? await this.previewGithub(entry.source)
				: await this.previewRegistry(entry.source.name, "latest", entry.source.target);
		return {
			available: preview.version !== entry.version,
			...(preview.version !== entry.version ? { preview } : {}),
		};
	}

	private remember(
		view: Omit<MarketPreview, "token">,
		files?: Map<string, Buffer>,
		build?: PendingInstallation["build"],
	): MarketPreview {
		this.expirePreviews();
		let retainedBytes = [...(files?.values() ?? [])].reduce((sum, file) => sum + file.length, 0);
		for (const pending of this.pending.values())
			for (const file of pending.files?.values() ?? []) retainedBytes += file.length;
		while (this.pending.size && (this.pending.size >= 4 || retainedBytes > 128 * 1024 * 1024)) {
			const oldest = this.pending.keys().next().value!;
			for (const file of this.pending.get(oldest)?.files?.values() ?? []) retainedBytes -= file.length;
			this.pending.delete(oldest);
		}
		const result = { ...view, token: randomUUID() };
		this.pending.set(result.token, { view: result, files, build, expires: Date.now() + 10 * 60_000 });
		return result;
	}
	private expirePreviews(): void {
		for (const [token, entry] of this.pending) if (entry.expires <= Date.now()) this.pending.delete(token);
	}
	private async state(): Promise<InstallState> {
		const raw = await readJson(join(this.root, "installed.json"), { version: 1, installed: [] });
		const parsed = stateSchema.safeParse(raw);
		if (
			!parsed.success ||
			new Set(parsed.data.installed.map((entry) => entry.id)).size !== parsed.data.installed.length
		)
			throw new HttpError(409, "插件安装记录损坏，未覆盖");
		return parsed.data;
	}
	private async mcpConfig(): Promise<{ mcpServers: Record<string, McpServerConfig>; [key: string]: unknown }> {
		return z
			.object({ mcpServers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}) })
			.passthrough()
			.parse(await readJson(join(this.agentDirectory, "mcp.json"), { mcpServers: {} }));
	}
	private verifyConfiguration(entry: StoredInstallation, config: McpServerConfig | undefined): void {
		if (!config || hashMcpServers({ config }) !== entry.configHash)
			throw new HttpError(409, "此插件的 MCP 配置已被手动修改，未覆盖");
	}
	private async ensureDirectory(path: string): Promise<void> {
		await mkdir(path, { recursive: true });
		const canonical = await realpath(path);
		if ((await lstat(path)).isSymbolicLink() || resolve(canonical).toLowerCase() !== resolve(path).toLowerCase()) {
			throw new HttpError(403, "插件目录不能通过链接重定向");
		}
	}
	private async verifyOwnedDirectory(path: string): Promise<void> {
		const absolute = resolve(path);
		const parents = [
			join(this.agentDirectory, "skills"),
			join(this.root, "bundles"),
			join(this.agentDirectory, "disabled-skills"),
		];
		if (
			!parents.some((parent) => dirname(absolute) === parent) ||
			!/^market-[a-f0-9]{20}$/u.test(absolute.split(/[\\/]/u).at(-1) ?? "")
		) {
			throw new HttpError(403, "拒绝操作非市场管理的插件目录");
		}
		await this.ensureDirectory(absolute);
	}
	private async removeOwned(path: string): Promise<void> {
		await this.verifyOwnedDirectory(path);
		await rm(path, { recursive: true, force: true });
	}
	private serialize<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.mutation.then(operation);
		this.mutation = result.catch(() => undefined);
		return result;
	}
}
