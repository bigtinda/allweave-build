import { KERNEL_VERSION } from "./version.ts";

export interface UpdateStatus {
	/** Version of the running workbench. */
	currentVersion: string;
	/** Whether an update manifest URL is configured. */
	configured: boolean;
	/** Newest version found in the manifest, when the check succeeded. */
	latestVersion?: string;
	/** True when the manifest advertises a version newer than the running one. */
	available: boolean;
	/** Download or release page to open. */
	downloadUrl?: string;
	notes?: string;
	/** Reason the check could not run or failed. */
	message?: string;
	checkedAt?: string;
}

interface Manifest {
	version?: unknown;
	url?: unknown;
	notes?: unknown;
}

function compareVersions(left: string, right: string): number {
	const leftParts = left.split(".").map(Number);
	const rightParts = right.split(".").map(Number);
	for (let index = 0; index < 3; index += 1) {
		const leftPart = Number.isFinite(leftParts[index]) ? leftParts[index] : 0;
		const rightPart = Number.isFinite(rightParts[index]) ? rightParts[index] : 0;
		if (leftPart !== rightPart) return leftPart - rightPart;
	}
	return 0;
}

const CACHE_MS = 10 * 60_000;

/**
 * Lightweight update check: read a static manifest and tell the user whether a
 * newer version exists. It never downloads or installs anything.
 */
export class UpdateChecker {
	private readonly manifestUrl?: string;
	private readonly fetchImpl: typeof fetch;
	private cached?: { status: UpdateStatus; at: number };

	constructor(options: { manifestUrl?: string; fetchImpl?: typeof fetch } = {}) {
		const url = options.manifestUrl?.trim();
		this.manifestUrl = url ? url : undefined;
		this.fetchImpl = options.fetchImpl ?? fetch;
	}

	async check(force = false): Promise<UpdateStatus> {
		if (!this.manifestUrl) {
			return {
				currentVersion: KERNEL_VERSION,
				configured: false,
				available: false,
				message: "未配置更新清单地址（ALLWEAVE_UPDATE_MANIFEST_URL）",
			};
		}
		if (!force && this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.status;
		const status = await this.fetchManifest();
		this.cached = { status, at: Date.now() };
		return status;
	}

	private async fetchManifest(): Promise<UpdateStatus> {
		const base: UpdateStatus = {
			currentVersion: KERNEL_VERSION,
			configured: true,
			available: false,
			checkedAt: new Date().toISOString(),
		};
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 5_000);
		try {
			const response = await this.fetchImpl(this.manifestUrl!, {
				signal: controller.signal,
				headers: { accept: "application/json" },
			});
			if (!response.ok) return { ...base, message: `更新清单返回 ${response.status}` };
			const manifest = (await response.json()) as Manifest;
			const latestVersion = typeof manifest.version === "string" ? manifest.version.trim() : "";
			if (!/^\d+\.\d+\.\d+$/u.test(latestVersion)) return { ...base, message: "更新清单缺少有效的 version" };
			return {
				...base,
				latestVersion,
				available: compareVersions(latestVersion, KERNEL_VERSION) > 0,
				...(typeof manifest.url === "string" && /^https?:\/\//u.test(manifest.url)
					? { downloadUrl: manifest.url }
					: {}),
				...(typeof manifest.notes === "string" ? { notes: manifest.notes.slice(0, 500) } : {}),
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { ...base, message: /abort/iu.test(message) ? "更新检查超时" : `更新检查失败：${message}` };
		} finally {
			clearTimeout(timer);
		}
	}
}
