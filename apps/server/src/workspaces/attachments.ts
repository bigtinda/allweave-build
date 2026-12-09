import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HttpError, workspacePath } from "../security.ts";
import { readImageDimensions } from "./image-size.ts";
import { detectImageMimeType } from "./workspace-access.ts";

/** A single attachment may be large; each upload request carries at most one of them. */
export const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;
/** Keep the provider-side base64 payload inside the default 4.5 MiB image profile. */
export const MAX_IMAGE_ATTACHMENT_BYTES = 4.5 * 1024 * 1024;
/** Largest accepted image edge. Models degrade above this and the client already downsizes. */
export const MAX_IMAGE_EDGE = 2000;
export const ATTACHMENT_DIRECTORY = ".attachments";
const imageMimeTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function assertImageEdge(data: Buffer): void {
	const dimensions = readImageDimensions(data);
	if (!dimensions) return;
	if (dimensions.width > MAX_IMAGE_EDGE || dimensions.height > MAX_IMAGE_EDGE) {
		throw new HttpError(
			413,
			`图片最长边不能超过 ${MAX_IMAGE_EDGE}px（当前 ${dimensions.width}×${dimensions.height}）`,
		);
	}
}

export interface SavedAttachment {
	name: string;
	path: string;
	size: number;
	mimeType: string;
}

function safeFileName(input: string): string {
	const name = input
		.replace(/[\\/]/gu, "_")
		.replace(/[\u0000-\u001f\u007f]/gu, "")
		.trim()
		.slice(0, 200);
	return name || "attachment";
}

export function isSessionAttachment(sessionId: string, path: string): boolean {
	const prefix = `${ATTACHMENT_DIRECTORY}/${sessionId}/`;
	if (!path.startsWith(prefix) || path.includes("\\")) return false;
	return !path
		.slice(prefix.length)
		.split("/")
		.some((segment) => segment === ".." || segment === "." || segment === "");
}

async function ensureDirectory(root: string, sessionId: string): Promise<string> {
	const directory = join(root, ATTACHMENT_DIRECTORY, sessionId);
	await mkdir(directory, { recursive: true });
	await writeFile(join(root, ATTACHMENT_DIRECTORY, ".gitignore"), "*\n", { flag: "wx" }).catch((error: unknown) => {
		if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "EEXIST") throw error;
	});
	return directory;
}

/** Persist an uploaded attachment inside the workspace and return its relative path. */
export async function saveAttachment(
	root: string,
	sessionId: string,
	name: string,
	data: Buffer,
	kind: "text" | "image",
): Promise<SavedAttachment> {
	if (!data.length) throw new HttpError(400, "附件为空");
	if (data.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, "单个附件不能超过 32 MB");
	const safe = safeFileName(name);
	if (kind === "image") {
		if (Math.ceil(data.length / 3) * 4 > MAX_IMAGE_ATTACHMENT_BYTES)
			throw new HttpError(413, "图片压缩后不能超过 4.5 MB");
		const mimeType = await detectImageMimeType(data);
		if (!mimeType || !imageMimeTypes.has(mimeType)) throw new HttpError(415, "仅支持 PNG、JPEG、GIF、WebP 图片");
		assertImageEdge(data);
		const directory = await ensureDirectory(root, sessionId);
		const fileName = `${randomUUID()}-${safe}`;
		await writeFile(join(directory, fileName), data);
		return {
			name: safe,
			path: `${ATTACHMENT_DIRECTORY}/${sessionId}/${fileName}`,
			size: data.length,
			mimeType,
		};
	}
	if (data.includes(0)) throw new HttpError(415, "仅支持文本附件");
	const directory = await ensureDirectory(root, sessionId);
	const fileName = `${randomUUID()}-${safe}`;
	await writeFile(join(directory, fileName), data);
	return {
		name: safe,
		path: `${ATTACHMENT_DIRECTORY}/${sessionId}/${fileName}`,
		size: data.length,
		mimeType: "text/plain",
	};
}

/** Reject a message that points at any file outside this session's attachment folder. */
export async function checkAttachment(
	root: string,
	sessionId: string,
	path: string,
	mimeType?: string,
): Promise<SavedAttachment> {
	if (!isSessionAttachment(sessionId, path)) throw new HttpError(403, "附件路径无效");
	const target = await workspacePath(root, path);
	const info = await stat(target).catch(() => undefined);
	if (!info?.isFile()) throw new HttpError(404, "附件不存在");
	const detected = await detectImageMimeType(target);
	if (mimeType && detected !== mimeType) throw new HttpError(415, "图片格式与内容不一致");
	if (detected) assertImageEdge(await readFile(target));
	return {
		name: path.slice(path.lastIndexOf("/") + 1).replace(/^[0-9a-f-]{37}-/u, ""),
		path,
		size: info.size,
		mimeType: detected ?? "text/plain",
	};
}
