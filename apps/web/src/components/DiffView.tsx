import hljs from "highlight.js";
import { useMemo } from "react";

interface DiffLine {
	type: "context" | "add" | "del";
	text: string;
	oldNumber?: number;
	newNumber?: number;
	html: string;
}

interface DiffHunk {
	header: string;
	label: string;
	lines: DiffLine[];
}

export interface ParsedDiff {
	hunks: DiffHunk[];
	additions: number;
	deletions: number;
	binary: boolean;
	empty: boolean;
}

function escapeHtml(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function highlight(code: string, language: string): string {
	if (!code.trim()) return "&nbsp;";
	try {
		if (language !== "plaintext" && hljs.getLanguage(language)) {
			return hljs.highlight(code, { language, ignoreIllegals: true }).value;
		}
	} catch {
		// Fall back to escaped text.
	}
	return escapeHtml(code);
}

export function parseUnifiedDiff(text: string, language = "plaintext"): ParsedDiff {
	if (!text.trim()) return { hunks: [], additions: 0, deletions: 0, binary: false, empty: true };
	if (text.includes("Binary files") || text.startsWith("GIT binary patch")) {
		return { hunks: [], additions: 0, deletions: 0, binary: true, empty: false };
	}
	const lines = text.replace(/\r\n?/gu, "\n").split("\n");
	const hunks: DiffHunk[] = [];
	let current: DiffHunk | undefined;
	let oldNumber = 0;
	let newNumber = 0;
	let additions = 0;
	let deletions = 0;
	for (const raw of lines) {
		const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/u.exec(raw);
		if (match) {
			current = {
				header: raw,
				label: match[5].trim(),
				lines: [],
			};
			hunks.push(current);
			oldNumber = Number(match[1]);
			newNumber = Number(match[3]);
			continue;
		}
		if (!current) continue;
		if (raw.startsWith("\\ No newline")) continue;
		const marker = raw[0];
		const content = raw.slice(1);
		if (marker === "+") {
			current.lines.push({
				type: "add",
				text: content,
				newNumber,
				html: highlight(content, language),
			});
			newNumber += 1;
			additions += 1;
		} else if (marker === "-") {
			current.lines.push({
				type: "del",
				text: content,
				oldNumber,
				html: highlight(content, language),
			});
			oldNumber += 1;
			deletions += 1;
		} else if (marker === " " || raw === "") {
			current.lines.push({
				type: "context",
				text: content,
				oldNumber,
				newNumber,
				html: highlight(content, language),
			});
			oldNumber += 1;
			newNumber += 1;
		}
	}
	return { hunks, additions, deletions, binary: false, empty: false };
}

export function DiffView({
	text,
	language,
	emptyLabel = "没有差异",
	showCount = false,
}: {
	text: string;
	language?: string;
	emptyLabel?: string;
	showCount?: boolean;
}) {
	const diff = useMemo(() => parseUnifiedDiff(text, language), [text, language]);
	if (diff.empty) {
		return <div className="diff-empty">{emptyLabel}</div>;
	}
	if (diff.binary) {
		return <div className="diff-empty">二进制文件无法显示差异</div>;
	}
	return (
		<div className="diff-view">
			{diff.hunks.map((hunk, hunkIndex) => (
				<div className="diff-hunk" key={`${hunk.header}:${hunk.lines[0]?.oldNumber ?? 0}`}>
					<div className="diff-hunk__head">
						<span className="mono">{hunk.header}</span>
						<span className="diff-hunk__label">{hunk.label}</span>
						{showCount && hunkIndex === 0 ? (
							<span className="diff-hunk__aside">{diff.hunks.length} 个差异块</span>
						) : null}
					</div>
					{hunk.lines.map((line) => (
						<div
							className={`diff-line diff-line--${line.type}`}
							key={`${line.type}:${line.oldNumber ?? ""}:${line.newNumber ?? ""}`}
						>
							<span className="diff-line__old">{line.oldNumber ?? ""}</span>
							<span className="diff-line__new">{line.newNumber ?? ""}</span>
							<span className="diff-line__sign">
								{line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
							</span>
							<code
								className="diff-line__code"
								// biome-ignore lint/security/noDangerouslySetInnerHtml: highlight.js escapes the interpolated source text.
								dangerouslySetInnerHTML={{ __html: line.html }}
							/>
						</div>
					))}
				</div>
			))}
		</div>
	);
}
