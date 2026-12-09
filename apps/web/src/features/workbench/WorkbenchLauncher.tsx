import {
	ChevronRight,
	Compass,
	FileCode2,
	Folder,
	GitBranch,
	Globe,
	LayoutGrid,
	MoreHorizontal,
	Play,
	Sparkles,
} from "lucide-react";
import { BuildMark } from "../../components/BuildMark.tsx";
import type { WorkbenchTool } from "../../stores/app.ts";

const TOOLS: Array<{
	tool: WorkbenchTool;
	label: string;
	hint?: string;
	shortcut?: string;
	icon: typeof Folder;
	tone: string;
}> = [
	{
		tool: "files",
		label: "工作区文件",
		hint: "浏览与预览工作区文件",
		shortcut: "Ctrl P",
		icon: Folder,
		tone: "amber",
	},
	{
		tool: "editor",
		label: "编辑器",
		hint: "打开文件、Markdown 与差异预览",
		icon: FileCode2,
		tone: "grey",
	},
	{
		tool: "git",
		label: "代码审查和变更",
		hint: "查看未提交变更与提交记录",
		icon: GitBranch,
		tone: "grey",
	},
	{
		tool: "terminal",
		label: "新建终端",
		hint: "运行命令与查看后台任务",
		shortcut: "Ctrl `",
		icon: ChevronRight,
		tone: "blue",
	},
	{
		tool: "browser",
		label: "浏览器",
		hint: "在应用内打开网页",
		shortcut: "Ctrl T",
		icon: Globe,
		tone: "blue",
	},
	{
		tool: "browser",
		label: "Browser Skill",
		hint: "使用内置浏览器完成网页操作",
		icon: Sparkles,
		tone: "orange",
	},
];

export function WorkbenchLauncher({ onOpen, onMore }: { onOpen: (tool: WorkbenchTool) => void; onMore: () => void }) {
	return (
		<div className="workbench-launcher">
			<div className="workbench-launcher__head">
				<span className="workbench-launcher__brand">
					<BuildMark size={14} />
					<span>Build · 会话工作台</span>
				</span>
				<span className="workbench-launcher__start">
					<Play size={9} />
					开始
				</span>
			</div>
			<div className="workbench-launcher__body">
				<div className="workbench-launcher__mark">
					<Compass size={22} />
				</div>
				<div className="workbench-launcher__list">
					{TOOLS.map((entry) => {
						const Icon = entry.icon;
						return (
							<button
								type="button"
								key={`${entry.label}-${entry.tool}`}
								className={`workbench-launch-card workbench-launch-card--${entry.tone}`}
								onClick={() => onOpen(entry.tool)}
							>
								<span className="workbench-launch-card__icon">
									<Icon size={15} />
								</span>
								<span className="workbench-launch-card__body">
									<span className="workbench-launch-card__label">{entry.label}</span>
									{entry.hint ? <span className="workbench-launch-card__hint">{entry.hint}</span> : null}
								</span>
								{entry.shortcut ? <kbd className="workbench-launch-card__kbd">{entry.shortcut}</kbd> : null}
							</button>
						);
					})}
					<button type="button" className="workbench-launch-card workbench-launch-card--grey" onClick={onMore}>
						<span className="workbench-launch-card__icon">
							<LayoutGrid size={15} />
						</span>
						<span className="workbench-launch-card__body">
							<span className="workbench-launch-card__label">更多工具</span>
							<span className="workbench-launch-card__hint">在设置中管理技能与插件</span>
						</span>
						<MoreHorizontal size={13} className="workbench-launch-card__end" />
					</button>
				</div>
			</div>
		</div>
	);
}
