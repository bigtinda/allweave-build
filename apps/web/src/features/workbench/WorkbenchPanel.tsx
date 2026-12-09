import type { SessionSummary, Workspace } from "@allweave/protocol";
import {
	ChevronLeft,
	FileCode2,
	FolderTree,
	GitBranch,
	Globe,
	Maximize2,
	Minimize2,
	Plus,
	Terminal,
	X,
} from "lucide-react";
import type { WorkbenchTool } from "../../stores/app.ts";
import { useAppStore } from "../../stores/app.ts";
import { EditorPane } from "../editor/EditorPane.tsx";
import { FilesView } from "../files/FilesView.tsx";
import { GitView } from "../git/GitView.tsx";
import { TerminalView } from "../terminal/TerminalView.tsx";
import { BrowserTool } from "./BrowserTool.tsx";
import { WorkbenchLauncher } from "./WorkbenchLauncher.tsx";

const TOOL_META: Record<WorkbenchTool, { label: string; icon: typeof FileCode2 }> = {
	editor: { label: "编辑器", icon: FileCode2 },
	files: { label: "文件", icon: FolderTree },
	git: { label: "Git", icon: GitBranch },
	terminal: { label: "终端", icon: Terminal },
	browser: { label: "浏览器", icon: Globe },
};

export function WorkbenchPanel({
	workspace,
	workspaceId,
	sessionId,
	sessions,
	focus,
	expanded,
	openRequest,
	onToggleExpanded,
	onBack,
	onNewSession,
	onOpenSession,
	onOpenSettings,
}: {
	workspace: Workspace | undefined;
	workspaceId: string;
	sessionId: string;
	sessions: SessionSummary[];
	focus: boolean;
	expanded: boolean;
	openRequest?: { path: string; id: number };
	onToggleExpanded: () => void;
	onBack: () => void;
	onNewSession: () => void;
	onOpenSession: (id: string) => void;
	onOpenSettings: () => void;
}) {
	const tabs = useAppStore((state) => state.workbenchTabs);
	const activeTool = useAppStore((state) => state.activeTool);
	const openTool = useAppStore((state) => state.openTool);
	const closeTool = useAppStore((state) => state.closeTool);
	const activateTool = useAppStore((state) => state.activateTool);

	return (
		<section className="workbench" aria-label="工作台">
			<div className="workbench-tabs">
				{focus ? (
					<button type="button" className="workbench-back" onClick={onBack}>
						<ChevronLeft size={13} />
						返回会话
					</button>
				) : null}
				<div className="workbench-tabs__list" role="tablist" aria-label="工作台工具">
					{tabs.map((tool) => {
						const meta = TOOL_META[tool];
						const Icon = meta.icon;
						const active = activeTool === tool;
						return (
							<div className={`workbench-tab ${active ? "workbench-tab--active" : ""}`} key={tool}>
								<button
									type="button"
									role="tab"
									aria-selected={active}
									className="workbench-tab__label"
									onClick={() => activateTool(tool)}
								>
									<Icon size={12} />
									<span>{meta.label}</span>
								</button>
								<button
									type="button"
									className="workbench-tab__close"
									aria-label={`关闭${meta.label}`}
									onClick={() => closeTool(tool)}
								>
									<X size={10} />
								</button>
							</div>
						);
					})}
					{tabs.length === 0 ? <span className="workbench-tabs__empty">工作台</span> : null}
				</div>
				<button
					type="button"
					className="workbench-tabs__add"
					aria-label="打开工具"
					title="打开工具"
					onClick={() => activateTool(null)}
				>
					<Plus size={13} />
				</button>
				{!focus ? (
					<button
						type="button"
						className={`icon-btn ${expanded ? "icon-btn--active" : ""}`}
						aria-label={expanded ? "还原工作台" : "全屏工作台"}
						aria-pressed={expanded}
						title={expanded ? "还原工作台" : "全屏工作台"}
						onClick={onToggleExpanded}
					>
						{expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
					</button>
				) : null}
			</div>
			<div className="workbench-body">
				{activeTool === null ? <WorkbenchLauncher onOpen={openTool} onMore={onOpenSettings} /> : null}
				{tabs.map((tool) => (
					<div
						key={tool}
						className={`workbench-view ${activeTool === tool ? "workbench-view--active" : ""}`}
						aria-hidden={activeTool !== tool}
					>
						{tool === "editor" ? <EditorPane workspaceId={workspaceId} /> : null}
						{tool === "files" ? (
							<FilesView
								workspaceId={workspaceId}
								workspace={workspace}
								onNewSession={onNewSession}
								openRequest={openRequest}
								leftOpen
								rightOpen
							/>
						) : null}
						{tool === "git" ? (
							<GitView workspaceId={workspaceId} workspace={workspace} leftOpen rightOpen />
						) : null}
						{tool === "terminal" ? (
							<TerminalView
								sessionId={sessionId}
								sessions={sessions}
								onOpenSession={onOpenSession}
								leftOpen
								rightOpen
							/>
						) : null}
						{tool === "browser" ? <BrowserTool /> : null}
					</div>
				))}
			</div>
		</section>
	);
}
