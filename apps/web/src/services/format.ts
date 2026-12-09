const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number | undefined): string {
	if (bytes === undefined || !Number.isFinite(bytes)) return "—";
	if (bytes < 1024) return `${bytes} B`;
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < UNITS.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value >= 100 ? Math.round(value) : value.toFixed(value >= 10 ? 1 : 2)} ${UNITS[unit]}`;
}

export function formatCount(count: number | undefined): string {
	if (count === undefined || !Number.isFinite(count)) return "—";
	if (count < 1000) return String(count);
	if (count < 1_000_000) return `${(count / 1000).toFixed(count < 100_000 ? 1 : 0)}k`;
	return `${(count / 1_000_000).toFixed(1)}M`;
}

export function formatCost(value: number | undefined): string {
	if (value === undefined || !Number.isFinite(value)) return "—";
	if (value === 0) return "¥0.00";
	if (value < 0.01) return `¥${value.toFixed(4)}`;
	return `¥${value.toFixed(2)}`;
}

export function formatDuration(ms: number | undefined): string {
	if (ms === undefined || !Number.isFinite(ms)) return "—";
	if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
	const minutes = Math.floor(ms / 60_000);
	const hours = Math.floor(minutes / 60);
	if (hours > 0) return `${hours} 小时 ${minutes % 60} 分钟`;
	return `${minutes} 分钟`;
}

export function formatTime(iso: string | undefined): string {
	if (!iso) return "";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function formatDate(iso: string | undefined): string {
	if (!iso) return "";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function formatDateTime(iso: string | undefined): string {
	if (!iso) return "";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return `${formatDate(iso)} ${formatTime(iso)}`;
}

export function formatRelative(iso: string | undefined): string {
	if (!iso) return "";
	const timestamp = new Date(iso).getTime();
	if (Number.isNaN(timestamp)) return "";
	const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
	if (seconds < 60) return "刚刚";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} 分钟前`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} 小时前`;
	const days = Math.round(hours / 24);
	if (days === 1) return "昨天";
	if (days < 30) return `${days} 天前`;
	const months = Math.round(days / 30);
	if (months < 12) return `${months} 个月前`;
	return formatDate(iso);
}

export function baseName(path: string): string {
	const normalized = path.replace(/\\/gu, "/").replace(/\/+$/u, "");
	const index = normalized.lastIndexOf("/");
	return index === -1 ? normalized : normalized.slice(index + 1);
}

export function dirName(path: string): string {
	const normalized = path.replace(/\\/gu, "/");
	const index = normalized.lastIndexOf("/");
	return index <= 0 ? "" : normalized.slice(0, index);
}

export function relativePath(path: string, root: string | undefined): string {
	if (!root) return path;
	const normalizedRoot = root.replace(/\\/gu, "/").replace(/\/+$/u, "");
	const normalizedPath = path.replace(/\\/gu, "/");
	return normalizedPath.startsWith(`${normalizedRoot}/`) ? normalizedPath.slice(normalizedRoot.length + 1) : path;
}

export function languageForPath(path: string): string {
	const extension = path.split(".").pop()?.toLowerCase() ?? "";
	const map: Record<string, string> = {
		ts: "typescript",
		tsx: "typescript",
		js: "javascript",
		jsx: "javascript",
		mjs: "javascript",
		cjs: "javascript",
		json: "json",
		css: "css",
		scss: "scss",
		less: "less",
		html: "html",
		md: "markdown",
		mdx: "markdown",
		yml: "yaml",
		yaml: "yaml",
		toml: "ini",
		ini: "ini",
		sh: "shell",
		bash: "shell",
		ps1: "powershell",
		py: "python",
		go: "go",
		rs: "rust",
		java: "java",
		c: "c",
		h: "c",
		cpp: "cpp",
		hpp: "cpp",
		sql: "sql",
		xml: "xml",
		svg: "xml",
	};
	return map[extension] ?? "plaintext";
}

export function shortSha(sha: string | undefined): string {
	if (!sha) return "";
	return sha.slice(0, 7);
}

export function compactPath(path: string, max = 46): string {
	if (path.length <= max) return path;
	const normalized = path.replace(/\\/gu, "/");
	const parts = normalized.split("/");
	const tail = parts.at(-1) ?? normalized;
	const head = parts.slice(0, Math.max(1, parts.length - 2)).join("/");
	const available = max - tail.length - 4;
	return available > 6 ? `${head.slice(0, available)}…/${tail}` : `…/${tail}`;
}
