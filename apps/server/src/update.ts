import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { KERNEL_VERSION } from "./version.ts";

export interface ReleaseAsset {
	name: string;
	size: number;
	url: string;
	digest?: string;
}

export interface DownloadedUpdate {
	name: string;
	path: string;
	size: number;
	verified: boolean;
}

export interface UpdateStatus {
	currentVersion: string;
	configured: boolean;
	latestVersion?: string;
	available: boolean;
	downloadUrl?: string;
	notes?: string;
	message?: string;
	checkedAt?: string;
	asset?: ReleaseAsset;
	downloaded?: DownloadedUpdate;
}

interface ReleaseResponse {
	tag_name?: unknown;
	body?: unknown;
	html_url?: unknown;
	assets?: Array<{ name?: unknown; size?: unknown; browser_download_url?: unknown; digest?: unknown }>;
}

interface Options {
	directory: string;
	currentVersion?: string;
	repo?: string;
	fetchImpl?: typeof fetch;
}

const CACHE_MS = 10 * 60_000;

function parseVersion(value: string): number[] {
	const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(value.trim());
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0];
}

function compareVersions(left: string, right: string): number {
	const a = parseVersion(left);
	const b = parseVersion(right);
	for (let index = 0; index < 3; index += 1) {
		if (a[index] !== b[index]) return a[index] - b[index];
	}
	return 0;
}

/** Which Linux package the host can install, based on its package manager. */
export function linuxPackageKind(): "deb" | "rpm" {
	if (existsSync("/usr/bin/dpkg") || existsSync("/bin/dpkg")) return "deb";
	return "rpm";
}

export function assetPattern(version: string, platform: NodeJS.Platform, arch: string): RegExp {
	if (platform === "win32") return new RegExp(`^AllWeaveBuild-${version}-windows-(x64|arm64)-setup\\.exe$`, "u");
	if (platform === "linux") {
		const kind = linuxPackageKind();
		const archName = arch === "arm64" ? "arm64" : "amd64";
		return kind === "deb"
			? new RegExp(`^AllWeaveBuild-${version}-linux-${archName}\\.deb$`, "u")
			: new RegExp(`^AllWeaveBuild-${version}-linux-${arch === "arm64" ? "aarch64" : "x86_64"}\\.rpm$`, "u");
	}
	return new RegExp(`^AllWeaveBuild-${version}-${platform}-${arch}-setup\\.`, "u");
}

/**
 * Checks GitHub Releases for this distribution and downloads the matching
 * installer into the data directory. Nothing is installed automatically: the UI
 * opens the verified package with the system installer.
 */
export class UpdateChecker {
	private readonly directory: string;
	private readonly currentVersion: string;
	private readonly repo: string;
	private readonly fetchImpl: typeof fetch;
	private cached?: { status: UpdateStatus; at: number };
	private downloading?: Promise<UpdateStatus>;
	private readonly verified = new Set<string>();

	constructor(options: Options) {
		this.directory = options.directory;
		this.currentVersion = options.currentVersion?.trim() || KERNEL_VERSION;
		this.repo = options.repo?.trim() || "bigtinda/allweave-build";
		this.fetchImpl = options.fetchImpl ?? fetch;
	}

	async check(force = false): Promise<UpdateStatus> {
		if (!force && this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.status;
		const status = await this.fetchRelease();
		this.cached = { status, at: Date.now() };
		return status;
	}

	private async fetchRelease(): Promise<UpdateStatus> {
		const base: UpdateStatus = {
			currentVersion: this.currentVersion,
			configured: true,
			available: false,
			checkedAt: new Date().toISOString(),
		};
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 8_000);
		try {
			const response = await this.fetchImpl(`https://api.github.com/repos/${this.repo}/releases/latest`, {
				signal: controller.signal,
				headers: {
					accept: "application/vnd.github+json",
					"user-agent": "allweave-build-update",
					...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
				},
			});
			if (!response.ok) return { ...base, message: `更新检查返回 ${response.status}` };
			const release = (await response.json()) as ReleaseResponse;
			const latestVersion = typeof release.tag_name === "string" ? release.tag_name.replace(/^v/u, "").trim() : "";
			if (!/^\d+\.\d+\.\d+$/u.test(latestVersion)) return { ...base, message: "Release 缺少有效版本号" };
			const pattern = assetPattern(latestVersion, process.platform, process.arch);
			const match = (release.assets ?? []).find(
				(asset) => typeof asset.name === "string" && pattern.test(asset.name),
			);
			const asset: ReleaseAsset | undefined =
				match && typeof match.name === "string" && typeof match.browser_download_url === "string"
					? {
							name: match.name,
							size: typeof match.size === "number" ? match.size : 0,
							url: match.browser_download_url,
							...(typeof match.digest === "string" ? { digest: match.digest } : {}),
						}
					: undefined;
			return {
				...base,
				latestVersion,
				available: compareVersions(latestVersion, this.currentVersion) > 0,
				...(typeof release.html_url === "string" ? { downloadUrl: release.html_url } : {}),
				...(typeof release.body === "string" ? { notes: release.body.slice(0, 800) } : {}),
				...(asset ? { asset, ...(await this.existingDownload(asset)) } : {}),
				...(asset ? {} : { message: `该平台没有对应的 ${latestVersion} 安装包` }),
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { ...base, message: /abort/iu.test(message) ? "更新检查超时" : `更新检查失败：${message}` };
		} finally {
			clearTimeout(timer);
		}
	}

	async download(): Promise<UpdateStatus> {
		if (this.downloading) return this.downloading;
		this.downloading = this.downloadOnce().finally(() => {
			this.downloading = undefined;
		});
		return this.downloading;
	}

	private async downloadOnce(): Promise<UpdateStatus> {
		const status = await this.check(true);
		if (!status.asset) return status;
		const path = join(this.directory, "updates", basename(status.asset.name));
		if (existsSync(path)) {
			const info = await stat(path);
			if (info.size === status.asset.size) {
				return { ...status, downloaded: { name: status.asset.name, path, size: info.size, verified: true } };
			}
		}
		await mkdir(join(this.directory, "updates"), { recursive: true });
		try {
			const response = await this.fetchImpl(status.asset.url, {
				redirect: "follow",
				headers: { "user-agent": "allweave-build-update" },
			});
			if (!response.ok || !response.body) return { ...status, message: `下载失败：${response.status}` };
			await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
			const info = await stat(path);
			const verified = await this.verify(path, status.asset.digest);
			return {
				...status,
				...(verified ? {} : { message: "下载文件的 SHA-256 校验未通过，请勿安装" }),
				downloaded: { name: status.asset.name, path, size: info.size, verified },
			};
		} catch (error) {
			return { ...status, message: `下载失败：${error instanceof Error ? error.message : String(error)}` };
		}
	}

	private async existingDownload(asset: ReleaseAsset): Promise<{ downloaded?: DownloadedUpdate }> {
		const path = join(this.directory, "updates", basename(asset.name));
		try {
			const info = await stat(path);
			if (asset.size > 0 && info.size !== asset.size) return {};
			const verified = this.verified.has(path) || (await this.verify(path, asset.digest));
			return { downloaded: { name: asset.name, path, size: info.size, verified } };
		} catch {
			return {};
		}
	}

	private async verify(path: string, digest: string | undefined): Promise<boolean> {
		if (!digest?.startsWith("sha256:")) return false;
		const hash = createHash("sha256");
		hash.update(await readFile(path));
		const matches = hash.digest("hex") === digest.slice("sha256:".length);
		if (matches) this.verified.add(path);
		return matches;
	}

	/** Open the downloaded package with the system installer. */
	async open(): Promise<UpdateStatus> {
		const status = await this.check();
		const path = status.downloaded?.path;
		if (!path || !existsSync(path)) throw new Error("没有已下载的安装包");
		const directory = join(this.directory, "updates");
		const entries = await readdir(directory).catch((): string[] => []);
		if (!entries.includes(basename(path))) throw new Error("安装包路径不在更新目录内");
		const command = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
		const args = process.platform === "win32" ? ["/c", "start", "", path] : [path];
		const child = spawn(command, args, { detached: true, stdio: "ignore" });
		child.unref();
		return status;
	}
}
