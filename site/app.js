const repository = "bigtinda/allweave-build";
const releaseApi = `https://api.github.com/repos/${repository}/releases/latest`;
const releasePage = `https://github.com/${repository}/releases/latest`;

const platforms = {
	windows: /-windows-x64-setup\.exe$/i,
	linux: /-linux-amd64\.deb$/i,
	linuxRpm: /-linux-x86_64\.rpm$/i,
	android: /-android-debug\.apk$/i,
};

function formatBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes <= 0) return "—";
	const units = ["B", "KB", "MB", "GB"];
	const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
	return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatDate(value) {
	if (!value) return "—";
	try {
		return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" }).format(new Date(value));
	} catch {
		return value;
	}
}

function setText(selector, value) {
	const node = document.querySelector(selector);
	if (node) node.textContent = value;
}

function setLink(selector, href) {
	const node = document.querySelector(selector);
	if (node) node.setAttribute("href", href);
}

function shaOf(asset) {
	if (typeof asset?.digest === "string" && asset.digest.startsWith("sha256:")) return asset.digest.slice(7);
	return "";
}

function showAsset(platform, release) {
	const asset = release.assets?.find((entry) => platforms[platform].test(entry.name));
	const shaAsset = asset ? release.assets.find((entry) => entry.name === `${asset.name}.sha256`) : undefined;
	if (!asset) {
		setText(`[data-asset="${platform}"]`, "本次发布暂未提供");
		setText(`[data-meta="${platform}"]`, "查看 Releases 获取其他产物");
		setLink(`[data-download="${platform}"]`, releasePage);
		setLink(`[data-sha-link="${platform}"]`, releasePage);
		setText(`[data-sha="${platform}"]`, "—");
		return;
	}
	setText(`[data-asset="${platform}"]`, asset.name);
	setText(
		`[data-meta="${platform}"]`,
		`${formatBytes(asset.size)} · ${formatDate(release.published_at)}`,
	);
	setLink(`[data-download="${platform}"]`, asset.browser_download_url);
	setLink(`[data-sha-link="${platform}"]`, shaAsset?.browser_download_url ?? asset.browser_download_url);
	const sha = shaOf(asset);
	const node = document.querySelector(`[data-sha="${platform}"]`);
	if (node) {
		node.textContent = sha ? `${sha.slice(0, 20)}…` : "见同名 .sha256 文件";
		if (sha) node.setAttribute("title", sha);
	}
}

async function latestRelease() {
	try {
		const local = await fetch("./releases.json", { cache: "no-store" });
		if (local.ok) return await local.json();
	} catch {
		// Fall through to the API for local previews and old deployments.
	}
	const response = await fetch(releaseApi, { headers: { Accept: "application/vnd.github+json" } });
	if (!response.ok) throw new Error(`GitHub API ${response.status}`);
	return await response.json();
}

async function loadRelease() {
	try {
		const release = await latestRelease();
		const version = String(release.tag_name ?? "").replace(/^v/u, "");
		if (version) {
			setText("#latest-version", version);
			setText("#release-pill", `v${version}`);
		}
		const windows = release.assets?.find((entry) => platforms.windows.test(entry.name));
		if (windows) setLink("#download-top", windows.browser_download_url);
		showAsset("windows", release);
		showAsset("linux", release);
		showAsset("android", release);
		const rpm = release.assets?.find((entry) => platforms.linuxRpm.test(entry.name));
		setLink("[data-download="linux-rpm"]", rpm ? rpm.browser_download_url : releasePage);
	} catch (error) {
		console.warn("Latest release is unavailable", error);
		setText("#latest-version", "暂时无法读取");
		for (const platform of Object.keys(platforms)) {
			setText(`[data-asset="${platform}"]`, "在 Releases 查看");
			setText(`[data-meta="${platform}"]`, "GitHub API 暂时不可用");
			setLink(`[data-download="${platform}"]`, releasePage);
			setLink(`[data-sha-link="${platform}"]`, releasePage);
		}
	}
}

void loadRelease();
