import type { SessionSummary } from "@allweave/protocol";
import { useQuery } from "@tanstack/react-query";
import {
	ArrowRight,
	CornerDownLeft,
	FileText,
	FolderOpen,
	GitBranch,
	Globe,
	MessageSquare,
	Plus,
	Search,
	Settings,
	Terminal,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../services/api.ts";
import { createSearchIndex } from "../services/fuzzy-search.ts";
import type { SettingsSection, WorkbenchTool } from "../stores/app.ts";
import { useAppStore } from "../stores/app.ts";
import { Kbd } from "./ui.tsx";

interface Result {
	id: string;
	kind: "session" | "file" | "command";
	title: string;
	subtitle?: string;
	icon: "session" | "file" | "folder" | "terminal" | "git" | "browser" | "settings" | "plus";
	action: () => void;
}

interface FileHit {
	name: string;
	path: string;
	directory: boolean;
}

const COMMANDS: Array<{
	id: string;
	title: string;
	tool?: WorkbenchTool;
	section?: SettingsSection;
	icon: Result["icon"];
}> = [
	{ id: "cmd-new", title: "新建会话", icon: "plus" },
	{ id: "cmd-files", title: "打开工作区文件", tool: "files", icon: "folder" },
	{ id: "cmd-git", title: "打开 Git 变更", tool: "git", icon: "git" },
	{ id: "cmd-terminal", title: "打开终端与后台任务", tool: "terminal", icon: "terminal" },
	{ id: "cmd-browser", title: "打开内置浏览器", tool: "browser", icon: "browser" },
	{ id: "cmd-settings-models", title: "设置 · 模型与供应商", section: "models", icon: "settings" },
	{
		id: "cmd-settings-permissions",
		title: "设置 · 权限与审批",
		section: "permissions",
		icon: "settings",
	},
	{ id: "cmd-settings-storage", title: "设置 · 存储与备份", section: "storage", icon: "settings" },
	{ id: "cmd-settings-usage", title: "设置 · 用量与计费", section: "usage", icon: "settings" },
];

const ICONS = {
	session: MessageSquare,
	file: FileText,
	folder: FolderOpen,
	terminal: Terminal,
	git: GitBranch,
	browser: Globe,
	settings: Settings,
	plus: Plus,
};

const commandIndex = createSearchIndex(COMMANDS, ["title", "tool", "section"]);

export function GlobalSearch({
	open,
	onClose,
	workspaceId,
	sessions,
	onOpenSession,
	onOpenFile,
	onOpenTool,
	onNewSession,
}: {
	open: boolean;
	onClose: () => void;
	workspaceId: string;
	sessions: SessionSummary[];
	onOpenSession: (id: string) => void;
	onOpenFile: (path: string) => void;
	onOpenTool: (tool: WorkbenchTool) => void;
	onNewSession: () => void;
}) {
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const inputRef = useRef<HTMLInputElement>(null);
	const setView = useAppStore((state) => state.setView);
	const setSettingsSection = useAppStore((state) => state.setSettingsSection);
	const trimmed = query.trim();
	const sessionIndex = useMemo(
		() => createSearchIndex(sessions, [{ name: "title", weight: 2 }, "model.name"]),
		[sessions],
	);
	const filesByName = useQuery({
		queryKey: ["search", "name", workspaceId, trimmed],
		enabled: open && trimmed.length > 0 && Boolean(workspaceId),
		queryFn: () =>
			api<FileHit[]>(`/workspaces/${workspaceId}/files/search?q=${encodeURIComponent(trimmed)}&mode=name&limit=6`),
	});
	const filesByContent = useQuery({
		queryKey: ["search", "content", workspaceId, trimmed],
		enabled: open && trimmed.length > 1 && Boolean(workspaceId),
		queryFn: () =>
			api<FileHit[]>(
				`/workspaces/${workspaceId}/files/search?q=${encodeURIComponent(trimmed)}&mode=content&limit=5`,
			),
	});

	const results = useMemo<Result[]>(() => {
		const sessionMatches = trimmed
			? sessionIndex.search(trimmed, { limit: 5 }).map((result) => result.item)
			: sessions.slice(0, 5);
		const rows: Result[] = sessionMatches.slice(0, 5).map((session) => ({
			id: `session-${session.id}`,
			kind: "session",
			title: session.title,
			subtitle: `${session.status === "running" ? "运行中" : "会话"}${session.model ? ` · ${session.model.name}` : ""}`,
			icon: "session",
			action: () => {
				onOpenSession(session.id);
				onClose();
			},
		}));
		if (trimmed) {
			const seen = new Set<string>();
			for (const hit of [...(filesByName.data ?? []), ...(filesByContent.data ?? [])]) {
				if (seen.has(hit.path)) continue;
				seen.add(hit.path);
				rows.push({
					id: `file-${hit.path}`,
					kind: "file",
					title: hit.name,
					subtitle: hit.path,
					icon: hit.directory ? "folder" : "file",
					action: () => {
						onOpenFile(hit.path);
						onClose();
					},
				});
				if (rows.length >= 13) break;
			}
		}
		const commands = trimmed ? commandIndex.search(trimmed).map((result) => result.item) : COMMANDS;
		for (const command of commands) {
			rows.push({
				id: command.id,
				kind: "command",
				title: command.title,
				icon: command.icon,
				action: () => {
					if (command.id === "cmd-new") {
						onNewSession();
						onClose();
						return;
					}
					if (command.tool) {
						onOpenTool(command.tool);
						onClose();
						return;
					}
					if (command.section) setSettingsSection(command.section);
					setView("settings");
					onClose();
				},
			});
		}
		return rows;
	}, [
		trimmed,
		sessions,
		sessionIndex,
		filesByName.data,
		filesByContent.data,
		onOpenSession,
		onOpenFile,
		onOpenTool,
		onNewSession,
		onClose,
		setSettingsSection,
		setView,
	]);

	useEffect(() => {
		if (!open) return;
		setQuery("");
		setActive(0);
		const timer = setTimeout(() => inputRef.current?.focus(), 20);
		return () => clearTimeout(timer);
	}, [open]);

	useEffect(() => {
		setActive(0);
	}, []);

	if (!open) return null;

	const run = (result: Result | undefined) => {
		if (!result) return;
		result.action();
	};

	return (
		<div
			className="search-backdrop"
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				className="search-panel"
				role="dialog"
				aria-modal="true"
				aria-label="全局搜索"
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing) return;
					if (event.key === "Escape") onClose();
					if (event.key === "ArrowDown") {
						event.preventDefault();
						setActive((index) => Math.max(0, Math.min(index + 1, results.length - 1)));
					}
					if (event.key === "ArrowUp") {
						event.preventDefault();
						setActive((index) => Math.max(index - 1, 0));
					}
					if (event.key === "Enter") {
						event.preventDefault();
						run(results[active]);
					}
				}}
			>
				<div className="search-panel__input">
					<Search size={16} />
					<input
						ref={inputRef}
						value={query}
						onChange={(event) => {
							setQuery(event.target.value);
							setActive(0);
						}}
						placeholder="搜索会话、文件、命令"
						spellCheck={false}
						aria-label="搜索"
					/>
					<Kbd>Esc</Kbd>
				</div>
				<div className="search-panel__results">
					{results.length === 0 ? (
						<div className="empty" style={{ padding: 32 }}>
							<div className="empty__title">没有匹配的内容</div>
							<div className="empty__hint">试试文件名、会话标题或命令名。</div>
						</div>
					) : (
						results.map((result, index) => {
							const previous = results[index - 1];
							const Icon = ICONS[result.icon];
							return (
								<div key={result.id}>
									{!previous || previous.kind !== result.kind ? (
										<div className="search-group__title">
											{result.kind === "session" ? "会话" : result.kind === "file" ? "文件" : "命令"}
										</div>
									) : null}
									<button
										type="button"
										className={`search-row ${index === active ? "search-row--active" : ""}`}
										onMouseEnter={() => setActive(index)}
										onClick={() => run(result)}
									>
										<span className="search-row__icon">
											<Icon size={12} />
										</span>
										<span className="search-row__body">
											<span className="search-row__title">{result.title}</span>
											{result.subtitle ? <span className="search-row__sub">{result.subtitle}</span> : null}
										</span>
										{result.kind === "command" ? <ArrowRight size={12} className="search-row__hint" /> : null}
									</button>
								</div>
							);
						})
					)}
				</div>
				<div className="search-panel__foot">
					<span>
						<Kbd>↑</Kbd>
						<Kbd>↓</Kbd> 选择
					</span>
					<span>
						<CornerDownLeft size={11} /> 打开
					</span>
					<span style={{ marginLeft: "auto" }}>Build 全局搜索</span>
				</div>
			</div>
		</div>
	);
}
