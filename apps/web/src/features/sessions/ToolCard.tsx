import type { Approval, ChatToolResult, ToolCall } from "@allweave/protocol";
import { ChevronDown, ChevronRight, FileText, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { useMemo, useState } from "react";

const TOOL_LABELS: Record<string, string> = {
	read: "读取",
	read_file: "读取",
	write: "写入",
	write_file: "写入",
	edit: "编辑",
	edit_file: "编辑",
	multi_edit: "编辑",
	bash: "执行命令",
	run_command: "执行命令",
	shell: "执行命令",
	terminal: "执行命令",
	grep: "搜索",
	search: "搜索",
	glob: "匹配文件",
	find: "查找文件",
	list: "浏览目录",
	ls: "浏览目录",
	browser: "浏览器",
	web_search: "网页搜索",
	web_fetch: "读取网页",
};

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function pickString(record: Record<string, unknown>, keys: string[]): string {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return "";
}

function countLines(text: string): number {
	if (!text) return 0;
	return text.split("\n").length;
}

function outputText(output: unknown): string {
	if (output === undefined || output === null) return "";
	if (typeof output === "string") return output;
	try {
		return JSON.stringify(output, null, 2);
	} catch {
		return String(output);
	}
}

export function toolDiffStat(tool: ToolCall, result: ChatToolResult | undefined): { added?: number; deleted?: number } {
	const output = asRecord(tool.output);
	const added =
		typeof output.added === "number"
			? output.added
			: typeof output.additions === "number"
				? output.additions
				: undefined;
	const deleted =
		typeof output.deleted === "number"
			? output.deleted
			: typeof output.deletions === "number"
				? output.deletions
				: undefined;
	if (added !== undefined || deleted !== undefined) return { added, deleted };
	const text = result?.output ?? outputText(tool.output);
	if (!text) return {};
	let plus = 0;
	let minus = 0;
	for (const line of text.split("\n")) {
		if (line.startsWith("+") && !line.startsWith("+++")) plus += 1;
		if (line.startsWith("-") && !line.startsWith("---")) minus += 1;
	}
	return plus || minus ? { added: plus, deleted: minus } : {};
}

export function toolLabel(name: string): string {
	return TOOL_LABELS[name] ?? name;
}

export function toolPath(tool: ToolCall | Approval): string {
	const input = asRecord(tool.input);
	return pickString(input, ["path", "file_path", "filePath", "target", "notebook_path"]);
}

export function toolCommand(tool: ToolCall | Approval): string {
	const input = asRecord(tool.input);
	return pickString(input, ["command", "cmd", "commandline", "script"]);
}

function ToolIcon({ name }: { name: string }) {
	const label = toolLabel(name);
	if (label === "读取" || label === "浏览目录" || label === "查找文件") return <FileText size={13} />;
	if (label === "编辑" || label === "写入") return <Pencil size={13} />;
	if (label === "搜索" || label === "匹配文件" || label === "网页搜索") return <Search size={13} />;
	if (label === "执行命令") return <Terminal size={13} />;
	return <Wrench size={13} />;
}

export function ToolCard({
	tool,
	result,
	onOpenFile,
}: {
	tool: ToolCall;
	result?: ChatToolResult;
	onOpenFile?: (path: string) => void;
}) {
	const [expanded, setExpanded] = useState(false);
	const label = toolLabel(tool.name);
	const path = toolPath(tool);
	const command = toolCommand(tool);
	const stats = useMemo(() => toolDiffStat(tool, result), [tool, result]);
	const output = result?.output ?? outputText(tool.output);
	const statusLabel =
		tool.status === "running"
			? "运行中"
			: tool.status === "failed"
				? "失败"
				: tool.status === "approval"
					? "待确认"
					: "";
	const lines =
		tool.status === "completed" && (label === "读取" || label === "搜索") && output ? countLines(output) : undefined;
	const detail = expanded ? (
		<div className="tool-card__detail">
			{output ? (
				<pre className="tool-card__output">{output.length > 12_000 ? `${output.slice(0, 12_000)}\n…` : output}</pre>
			) : null}
			{!output && tool.status === "running" ? <span className="tool-card__wait">正在执行…</span> : null}
		</div>
	) : null;

	return (
		<div className={`tool-card ${tool.status === "failed" ? "tool-card--failed" : ""}`}>
			<div className="tool-card__head">
				<button
					type="button"
					className="tool-card__toggle"
					aria-expanded={expanded}
					onClick={() => setExpanded((value) => !value)}
				>
					<span className="tool-card__chevron">
						{expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
					</span>
					<span className="tool-card__icon">
						<ToolIcon name={tool.name} />
					</span>
					<span className="tool-card__label">{label}</span>
				</button>
				{path ? (
					<button
						type="button"
						className="tool-card__path"
						onClick={(event) => {
							event.stopPropagation();
							onOpenFile?.(path);
						}}
					>
						{path}
					</button>
				) : command ? (
					<span className="tool-card__command">{command}</span>
				) : (
					<span className="tool-card__command">{tool.name}</span>
				)}
				<span className="tool-card__grow" />
				{stats.added !== undefined ? <span className="delta delta--add">+{stats.added}</span> : null}
				{stats.deleted !== undefined ? <span className="delta delta--del">-{stats.deleted}</span> : null}
				{statusLabel ? (
					<span className={`tool-card__status tool-card__status--${tool.status}`}>{statusLabel}</span>
				) : lines !== undefined ? (
					<span className="tool-card__meta">{lines} 行</span>
				) : null}
			</div>
			{path || command ? (
				<div className="tool-card__submeta">
					<span>
						{tool.status === "running"
							? "正在执行…"
							: tool.status === "failed"
								? "执行失败"
								: tool.status === "completed"
									? label === "编辑" || label === "写入"
										? "修改已完成"
										: "已读取"
									: "等待确认"}
					</span>
					{tool.durationMs !== undefined ? (
						<>
							<span className="dot-sep">·</span>
							<span>
								{tool.durationMs < 1000 ? `${tool.durationMs} ms` : `${(tool.durationMs / 1000).toFixed(1)} s`}
							</span>
						</>
					) : null}
				</div>
			) : null}
			{detail}
		</div>
	);
}
