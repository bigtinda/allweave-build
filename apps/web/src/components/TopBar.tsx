import type { UsageSummary, Workspace } from "@allweave/protocol";
import {
	Check,
	ChevronDown,
	Copy,
	FolderClosed,
	FolderCog,
	Minus,
	Plus,
	Search,
	Settings,
	Square,
	Terminal,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatCost } from "../services/format.ts";
import { type AppView, useAppStore } from "../stores/app.ts";
import { BuildMark } from "./BuildMark.tsx";
import { IconButton, Kbd, Popover } from "./ui.tsx";

const NAV: Array<{ view: AppView; label: string }> = [{ view: "sessions", label: "会话" }];

function monthlyCost(usage: UsageSummary | undefined): number | undefined {
	if (!usage) return undefined;
	const now = new Date();
	const year = now.getFullYear();
	const month = now.getMonth();
	let total = 0;
	let seen = false;
	for (const record of usage) {
		for (const run of record.runs) {
			const date = new Date(run.startedAt);
			if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month) continue;
			seen = true;
			total += run.tokens?.cost ?? 0;
		}
	}
	return seen ? total : 0;
}

export function TopBar({
	workspace,
	workspaces,
	usage,
	onSearch,
	onSelectWorkspace,
	onAddWorkspace,
	onManageWorkspaces,
}: {
	workspace: Workspace | undefined;
	workspaces: Workspace[];
	usage: UsageSummary | undefined;
	onSearch: () => void;
	onSelectWorkspace: (id: string) => void;
	onAddWorkspace: () => void;
	onManageWorkspaces: () => void;
}) {
	const view = useAppStore((state) => state.view);
	const setView = useAppStore((state) => state.setView);
	const setSettingsSection = useAppStore((state) => state.setSettingsSection);
	const setPanel = useAppStore((state) => state.setPanel);
	const openTool = useAppStore((state) => state.openTool);
	const activeTool = useAppStore((state) => state.activeTool);
	const [switchOpen, setSwitchOpen] = useState(false);
	const [maximized, setMaximized] = useState(false);
	const switchRef = useRef<HTMLButtonElement>(null);
	const desktop = window.allweaveDesktop;
	const cost = monthlyCost(usage);
	const searchPlaceholder = view === "settings" ? "搜索设置项" : "搜索会话、文件、命令";
	useEffect(() => {
		if (!desktop) return;
		let active = true;
		const sync = () => {
			void desktop.isMaximized().then((value) => {
				if (active) setMaximized(value);
			});
		};
		sync();
		window.addEventListener("resize", sync);
		return () => {
			active = false;
			window.removeEventListener("resize", sync);
		};
	}, [desktop]);

	return (
		<header className="topbar">
			<div className="topbar__brand">
				<BuildMark size={17} />
				<span className="topbar__wordmark">Build</span>
			</div>
			<span className="topbar__divider" aria-hidden="true" />
			<button
				ref={switchRef}
				type="button"
				className="workspace-switch"
				aria-haspopup="dialog"
				aria-expanded={switchOpen}
				aria-label={`工作区：${workspace?.name ?? "选择工作区"}`}
				title={workspace?.name}
				onClick={() => setSwitchOpen((open) => !open)}
			>
				<FolderClosed size={14} />
				<span className="workspace-switch__name">{workspace?.name ?? "选择工作区"}</span>
				<ChevronDown size={12} />
			</button>
			<nav className="topnav" aria-label="主导航">
				{NAV.map((item) => (
					<button
						key={item.view}
						type="button"
						className={`topnav__item ${view === item.view ? "topnav__item--active" : ""}`}
						aria-current={view === item.view ? "page" : undefined}
						onClick={() => setView(item.view)}
					>
						{item.label}
					</button>
				))}
			</nav>
			<div className="topbar__right">
				<button type="button" className="omni" onClick={onSearch} aria-label={searchPlaceholder}>
					<Search size={13} />
					<span className="omni__label">{searchPlaceholder}</span>
					<Kbd>Ctrl K</Kbd>
				</button>
				{cost !== undefined ? (
					<button
						type="button"
						className="usage-chip"
						onClick={() => {
							setSettingsSection("usage");
							setView("settings");
						}}
						title="查看用量与计费"
					>
						<span className="usage-chip__muted">本月</span>
						{formatCost(cost)}
					</button>
				) : null}
				<div className="topbar__actions">
					<button
						type="button"
						className="icon-btn topbar__search-compact"
						aria-label={searchPlaceholder}
						onClick={onSearch}
					>
						<Search size={15} />
					</button>
					<IconButton
						label="终端工作台"
						active={view === "sessions" && activeTool === "terminal"}
						onClick={() => {
							setView("sessions");
							setPanel("sessions", "right", true);
							openTool("terminal");
						}}
					>
						<Terminal size={15} />
					</IconButton>
					<IconButton
						label="设置"
						active={view === "settings"}
						onClick={() => {
							setSettingsSection("models");
							setView("settings");
						}}
					>
						<Settings size={15} />
					</IconButton>
				</div>
			</div>
			{desktop ? (
				<div className="window-controls">
					<button
						type="button"
						className="window-control"
						aria-label="最小化"
						title="最小化"
						onClick={() => void desktop.minimize()}
					>
						<Minus size={15} />
					</button>
					<button
						type="button"
						className="window-control"
						aria-label={maximized ? "还原" : "最大化"}
						title={maximized ? "还原" : "最大化"}
						onClick={() => void desktop.toggleMaximize()}
					>
						{maximized ? <Copy size={13} /> : <Square size={13} />}
					</button>
					<button
						type="button"
						className="window-control window-control--close"
						aria-label="关闭"
						title="关闭"
						onClick={() => void desktop.close()}
					>
						<X size={15} />
					</button>
				</div>
			) : null}
			<Popover open={switchOpen} onClose={() => setSwitchOpen(false)} anchor={switchRef} width={300}>
				<div className="pop__head">
					<span>工作区</span>
					<span>{workspaces.length} 个</span>
				</div>
				{workspaces.map((entry) => (
					<button
						key={entry.id}
						type="button"
						className="workspace-item"
						onClick={() => {
							onSelectWorkspace(entry.id);
							setSwitchOpen(false);
						}}
					>
						<FolderClosed size={14} />
						<span style={{ minWidth: 0 }}>
							<span className="truncate" style={{ display: "block" }}>
								{entry.name}
							</span>
							<span className="workspace-item__path">{entry.path}</span>
						</span>
						{entry.id === workspace?.id ? <Check className="workspace-item__check icon-14" /> : null}
					</button>
				))}
				<div className="pop__sep" />
				<button
					type="button"
					className="pop__item"
					onClick={() => {
						setSwitchOpen(false);
						onAddWorkspace();
					}}
				>
					<Plus size={14} />
					添加工作区…
				</button>
				<button
					type="button"
					className="pop__item"
					onClick={() => {
						setSwitchOpen(false);
						onManageWorkspaces();
					}}
				>
					<FolderCog size={14} />
					管理工作区…
				</button>
			</Popover>
		</header>
	);
}
