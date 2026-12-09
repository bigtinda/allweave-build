import { unzipSync } from "fflate";
import { HttpError } from "../security.ts";

export function safePackagePath(path: string): string {
	const normalized = path.replace(/\\/gu, "/");
	if (
		!normalized ||
		normalized
			.split("/")
			.some(
				(part) =>
					!part ||
					part === "." ||
					part === ".." ||
					/[<>:"|?*\u0000-\u001f\u007f]/u.test(part) ||
					/[ .]$/u.test(part) ||
					/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
			)
	)
		throw new HttpError(400, "插件包含不安全或不支持的文件路径");
	return normalized;
}

export function unpackBundle(bytes: Buffer): Map<string, Buffer> {
	if (bytes.length > 32 * 1024 * 1024) throw new HttpError(413, "MCP Bundle 压缩包不能超过 32 MB");
	// Validate the central directory before allocating decompressed buffers.
	let end = bytes.length - 22;
	for (; end >= Math.max(0, bytes.length - 65_557); end--) {
		if (bytes.readUInt32LE(end) === 0x06054b50 && end + 22 + bytes.readUInt16LE(end + 20) === bytes.length) break;
	}
	if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new HttpError(400, "无效的 MCP Bundle ZIP 文件");
	if (
		bytes.readUInt16LE(end + 4) ||
		bytes.readUInt16LE(end + 6) ||
		bytes.readUInt16LE(end + 8) !== bytes.readUInt16LE(end + 10)
	)
		throw new HttpError(400, "不支持分卷压缩包");
	const count = bytes.readUInt16LE(end + 10);
	if (!count || count > 10_000) throw new HttpError(413, "插件文件数量过多");
	let cursor = bytes.readUInt32LE(end + 16);
	const paths = new Set<string>();
	let total = 0;
	for (let entry = 0; entry < count; entry++) {
		if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw new HttpError(400, "压缩目录损坏");
		const nameLength = bytes.readUInt16LE(cursor + 28);
		const next = cursor + 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
		if (next > end) throw new HttpError(400, "压缩目录损坏");
		const path = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
		const checked = safePackagePath(path.endsWith("/") ? path.slice(0, -1) : path).toLowerCase();
		if (paths.has(checked)) throw new HttpError(400, "插件包含重复的 Windows 文件路径");
		paths.add(checked);
		const mode = bytes.readUInt32LE(cursor + 38) >>> 16;
		if ((mode & 0o170000) === 0o120000) throw new HttpError(400, "插件不能包含符号链接");
		if (bytes.readUInt16LE(cursor + 8) & 1) throw new HttpError(400, "不支持加密插件包");
		total += bytes.readUInt32LE(cursor + 24);
		if (total > 128 * 1024 * 1024) throw new HttpError(413, "插件解压后不能超过 128 MB");
		cursor = next;
	}
	try {
		const result = unzipSync(bytes, {
			filter: (entry) => {
				if (entry.originalSize > 128 * 1024 * 1024) throw new Error("File too large");
				return !entry.name.endsWith("/");
			},
		});
		return new Map(Object.entries(result).map(([path, content]) => [safePackagePath(path), Buffer.from(content)]));
	} catch {
		throw new HttpError(400, "无法解压 MCP Bundle");
	}
}
