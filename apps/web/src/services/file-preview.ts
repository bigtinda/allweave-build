export type PreviewKind = "markdown" | "code" | "image" | "document" | "binary";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const DOCUMENT_EXTENSIONS = new Set([".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".pdf"]);
const BINARY_EXTENSIONS = new Set([
	".zip",
	".rar",
	".7z",
	".tar",
	".gz",
	".exe",
	".dll",
	".bin",
	".iso",
	".mp3",
	".wav",
	".flac",
	".mp4",
	".mov",
	".mkv",
	".avi",
	".ttf",
	".otf",
	".woff",
	".woff2",
	".ico",
	".bmp",
	".tiff",
	".psd",
]);

export function extensionOf(path: string): string {
	const index = path.lastIndexOf(".");
	return index >= 0 ? path.slice(index).toLowerCase() : "";
}

export function previewKind(path: string): PreviewKind {
	const extension = extensionOf(path);
	if (extension === ".md" || extension === ".markdown" || extension === ".mdx") return "markdown";
	if (IMAGE_EXTENSIONS.has(extension)) return "image";
	if (DOCUMENT_EXTENSIONS.has(extension)) return "document";
	if (BINARY_EXTENSIONS.has(extension)) return "binary";
	return "code";
}

export function previewFormatLabel(path: string): string {
	const extension = extensionOf(path).replace(".", "");
	if (extension === "md" || extension === "markdown" || extension === "mdx") return "Markdown";
	if (previewKind(path) === "document" || previewKind(path) === "image") return extension.toUpperCase();
	return extension ? extension.toUpperCase() : "文本";
}
