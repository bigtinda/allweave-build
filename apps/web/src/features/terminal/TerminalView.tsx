import type { SessionSummary } from "@allweave/protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Eraser,
	ExternalLink,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
	Plus,
	RotateCcw,
	Square,
	TerminalSquare,
	Trash2,
} from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import {
	clampPaneWidth,
	PaneResizer,
	useElementWidth,
	useStoredPaneOpen,
	useStoredPaneWidth,
} from "../../components/PaneResizer.tsx";
import { Button, IconButton, useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { formatDuration, formatRelative, formatTime } from "../../services/format.ts";
import { parseTerminalOutput } from "../../services/terminal-output.ts";
import { useAppStore } from "../../stores/app.ts";

type TerminalShell = "powershell" | "cmd" | "bash";

const SHELL_LABELS: Record<TerminalShell, string> = {
	powershell: "PowerShell",
	cmd: "cmd",
	bash: "Bash",
};

interface TaskView {
	id: string;
	sessionId: string;
	kind: "terminal" | "test";
	label: string;
	cwd: string;
	shell?: TerminalShell;
	startedAt: string;
	status: "running" | "succeeded" | "failed" | "killed";
	exitCode: number | null;
}

interface TaskOutput {
	data: string;
	nextOffset: number;
	running: boolean;
	exitCode: number | null;
}

function statusLabel(task: TaskView): string {
	if (task.status === "running") return "running";
	if (task.status === "succeeded") return `succeeded · exit 0`;
	if (task.status === "failed") return `failed · exit ${task.exitCode ?? "—"}`;
	return "killed";
}

function statusClass(task: TaskView): string {
	if (task.status === "running") return "task-status--running";
	if (task.status === "failed") return "task-status--failed";
	if (task.status === "killed") return "task-status--killed";
	return "task-status--ok";
}

export function TerminalView({
	sessionId,
	sessions,
	onOpenSession,
	leftOpen,
	rightOpen,
}: {
	sessionId: string;
	sessions: SessionSummary[];
	onOpenSession: (id: string) => void;
	leftOpen: boolean;
	rightOpen: boolean;
}) {
	const client = useQueryClient();
	const toast = useToast();
	const setView = useAppStore((state) => state.setView);
	const isWindows = /Windows/i.test(navigator.userAgent);
	const shells = useQuery({
		queryKey: ["terminal-shells"],
		queryFn: () => api<{ shells: TerminalShell[] }>("/terminal/shells"),
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const shellOptions = shells.data?.shells?.length
		? shells.data.shells
		: isWindows
			? (["powershell", "cmd"] as TerminalShell[])
			: (["bash"] as TerminalShell[]);
	const [shell, setShell] = useState<TerminalShell>(() => {
		try {
			const stored = localStorage.getItem("build.terminal.shell");
			if (stored === "powershell" || stored === "cmd" || stored === "bash") return stored;
		} catch {
			// Ignore.
		}
		return isWindows ? "powershell" : "bash";
	});
	useEffect(() => {
		if (shellOptions.length > 0 && !shellOptions.includes(shell)) setShell(shellOptions[0]);
	}, [shellOptions, shell]);
	const [selectedTaskId, setSelectedTaskId] = useState("");
	const [offset, setOffset] = useState(0);
	const [output, setOutput] = useState("");
	const outputSegments = useMemo(() => parseTerminalOutput(output), [output]);
	const [command, setCommand] = useState("");
	const [history, setHistory] = useState<string[]>([]);
	const [historyIndex, setHistoryIndex] = useState(-1);
	const outputRef = useRef<HTMLDivElement>(null);
	const commandRef = useRef<HTMLInputElement>(null);
	const pendingTaskRef = useRef("");
	const rootRef = useRef<HTMLDivElement>(null);
	const containerWidth = useElementWidth(rootRef);
	const [leftPref, setLeftPref] = useStoredPaneWidth("terminal.left", 190);
	const [rightPref, setRightPref] = useStoredPaneWidth("terminal.right", 220);
	const [tasksOpen, setTasksOpen] = useStoredPaneOpen("terminal.tasks", true);
	const [detailOpen, setDetailOpen] = useStoredPaneOpen("terminal.detail", true);
	const tasksVisible = leftOpen && tasksOpen;
	const detailVisible = rightOpen && detailOpen;
	const container = containerWidth || 760;
	const minCenter = 220;
	const minLeft = 160;
	const minRight = 180;
	const maxLeftLimit = Math.max(minLeft, Math.min(340, container - minRight - minCenter));
	const leftWidth = clampPaneWidth(leftPref, minLeft, maxLeftLimit);
	const maxRightLimit = Math.max(minRight, Math.min(360, container - leftWidth - minCenter));
	const rightWidth = clampPaneWidth(rightPref, minRight, maxRightLimit);
	const paneStyle = {
		"--left-w": tasksVisible ? `${leftWidth}px` : "0px",
		"--right-w": detailVisible ? `${rightWidth}px` : "0px",
	} as CSSProperties;
	const [pinned, setPinned] = useState(true);

	const session = sessions.find((entry) => entry.id === sessionId);
	const tasks = useQuery({
		queryKey: ["tasks", sessionId],
		enabled: Boolean(sessionId),
		queryFn: () => api<{ tasks: TaskView[] }>(`/sessions/${sessionId}/tasks`),
		refetchInterval: 2_500,
	});

	const allTasks = tasks.data?.tasks ?? [];
	const running = allTasks.filter((task) => task.status === "running");
	const finished = allTasks.filter((task) => task.status !== "running");
	const selectedTask = allTasks.find((task) => task.id === selectedTaskId);

	useEffect(() => {
		const selectedExists = allTasks.some((task) => task.id === selectedTaskId);
		if (selectedExists) pendingTaskRef.current = "";
		if (selectedTaskId && (selectedExists || pendingTaskRef.current === selectedTaskId)) return;
		if (pendingTaskRef.current && !allTasks.some((task) => task.id === pendingTaskRef.current)) return;
		if (selectedTaskId && allTasks.length === 0) return;
		const first = running[0] ?? allTasks[0];
		setSelectedTaskId(first?.id ?? "");
	}, [allTasks, running, selectedTaskId]);

	useEffect(() => {
		setOffset(0);
		setOutput("");
		setPinned(true);
	}, []);

	const taskOutput = useQuery({
		queryKey: ["task-output", sessionId, selectedTaskId, offset],
		enabled: Boolean(sessionId && selectedTaskId),
		queryFn: () => api<TaskOutput>(`/sessions/${sessionId}/tasks/${selectedTaskId}?offset=${offset}`),
		refetchInterval: selectedTask?.status === "running" ? 900 : false,
		staleTime: 0,
		gcTime: 0,
	});

	useEffect(() => {
		const data = taskOutput.data;
		if (!data) return;
		if (data.data) setOutput((current) => current + data.data);
		if (data.nextOffset !== offset) setOffset(data.nextOffset);
	}, [taskOutput.data, offset]);

	useEffect(() => {
		if (!pinned) return;
		const element = outputRef.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [pinned]);

	const kill = useMutation({
		mutationFn: (taskId: string) => api(`/sessions/${sessionId}/tasks/${taskId}/kill`, {}),
		onSuccess: () => {
			toast.push("已停止任务");
			void client.invalidateQueries({ queryKey: ["tasks", sessionId] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const clear = useMutation({
		mutationFn: () => api(`/sessions/${sessionId}/tasks`, undefined, "DELETE"),
		onSuccess: () => {
			setSelectedTaskId("");
			void client.invalidateQueries({ queryKey: ["tasks", sessionId] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const start = useMutation({
		mutationFn: (value: string) =>
			api<{ taskId: string }>(`/sessions/${sessionId}/terminal`, { command: value, shell }),
		onSuccess: (data, value) => {
			setHistory((entries) => (entries.at(-1) === value ? entries : [...entries, value].slice(-50)));
			setHistoryIndex(-1);
			setCommand("");
			pendingTaskRef.current = data.taskId;
			setSelectedTaskId(data.taskId);
			setOffset(0);
			setOutput("");
			setPinned(true);
			void client.invalidateQueries({ queryKey: ["tasks", sessionId] });
			requestAnimationFrame(() => commandRef.current?.focus());
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const taskGroups = useMemo(
		() => [
			{ key: "running", label: "运行中", tasks: running },
			{ key: "finished", label: "已结束", tasks: finished },
		],
		[running, finished],
	);

	if (!sessionId || !session) {
		return (
			<div className="view-surface terminal-view terminal-view--empty">
				<div className="terminal-empty">
					<TerminalSquare size={26} />
					<div className="terminal-empty__title">先打开一个会话</div>
					<div className="terminal-empty__text">
						终端任务属于某个会话。打开会话后，Build 执行的命令和测试会出现在这里。
					</div>
					<Button
						variant="primary"
						onClick={() => {
							setView("sessions");
						}}
					>
						前往会话
					</Button>
				</div>
			</div>
		);
	}

	return (
		<div
			ref={rootRef}
			className={`view-surface terminal-view ${tasksVisible ? "" : "is-left-collapsed"} ${
				detailVisible ? "" : "is-right-collapsed"
			}`}
			style={paneStyle}
		>
			<aside className="task-rail" aria-label="任务列表">
				<div className="task-rail__head">
					<div className="task-rail__title">
						<span>任务</span>
						<span className="task-rail__count">{allTasks.length}</span>
					</div>
					<div className="task-rail__actions">
						<IconButton label="聚焦命令输入" size="sm" onClick={() => commandRef.current?.focus()}>
							<Plus size={13} />
						</IconButton>
						<button
							type="button"
							className="link"
							disabled={finished.length === 0 || clear.isPending}
							onClick={() => clear.mutate()}
						>
							清理已结束
						</button>
					</div>
				</div>
				<div className="task-rail__list">
					{taskGroups.map((group) => (
						<div key={group.key} className={`task-group task-group--${group.key}`}>
							<div className="task-group__head">
								<span>{group.label}</span>
								<span className="task-group__count">{group.tasks.length}</span>
							</div>
							{group.tasks.length === 0 ? (
								<div className="task-group__empty">
									{group.key === "running" ? "没有正在运行的任务" : "暂无已结束任务"}
								</div>
							) : (
								group.tasks.map((task) => (
									<button
										type="button"
										key={task.id}
										className={`task-item ${task.id === selectedTaskId ? "task-item--active" : ""}`}
										onClick={() => setSelectedTaskId(task.id)}
									>
										<span className="task-item__label">{task.label}</span>
										<span className="task-item__meta">
											<span>{task.kind}</span>
											<span className="dot-sep">·</span>
											<span className={statusClass(task)}>{statusLabel(task)}</span>
											<span className="dot-sep">·</span>
											<span>{formatRelative(task.startedAt)}</span>
										</span>
									</button>
								))
							)}
						</div>
					))}
					<div className="task-rail__hint">运行命令会在当前会话的工作区目录中执行，并在后台持续输出。</div>
				</div>
			</aside>

			<section className="terminal-panel">
				{selectedTask ? (
					<>
						<div className="terminal-toolbar">
							<div className="terminal-toolbar__task">
								<span
									className={`status-dot ${selectedTask.status === "running" ? "status-dot--running" : selectedTask.status === "failed" ? "status-dot--error" : ""}`}
								/>
								<span className="terminal-toolbar__label">{selectedTask.label}</span>
								<span
									className={`pill ${selectedTask.status === "running" ? "pill--running" : selectedTask.status === "failed" ? "pill--danger" : "pill--idle"}`}
								>
									{selectedTask.status === "running" ? "running" : selectedTask.status}
								</span>
							</div>
							<div className="terminal-toolbar__actions">
								<IconButton
									label={tasksVisible ? "收起任务栏" : "展开任务栏"}
									size="sm"
									onClick={() => setTasksOpen(!tasksOpen)}
								>
									{tasksVisible ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
								</IconButton>
								<IconButton
									label={detailVisible ? "收起任务详情" : "展开任务详情"}
									size="sm"
									onClick={() => setDetailOpen(!detailOpen)}
								>
									{detailVisible ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
								</IconButton>
								<IconButton label="查看会话" size="sm" onClick={() => onOpenSession(session.id)}>
									<ExternalLink size={12} />
								</IconButton>
								<IconButton
									label="清屏"
									size="sm"
									onClick={() => {
										setOutput("");
										setOffset(0);
									}}
								>
									<Eraser size={12} />
								</IconButton>
								<Button
									variant="danger"
									size="sm"
									disabled={selectedTask.status !== "running" || kill.isPending}
									onClick={() => kill.mutate(selectedTask.id)}
								>
									停止运行
								</Button>
							</div>
						</div>
						<div
							ref={outputRef}
							className="terminal-output"
							onScroll={(event) => {
								const element = event.currentTarget;
								const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
								setPinned(distance < 40);
							}}
						>
							<div className="terminal-prompt">$ {selectedTask.label}</div>
							<pre className="terminal-pre">
								{outputSegments.map((segment) => (
									<span key={segment.offset} style={segment.style}>
										{segment.text}
									</span>
								))}
							</pre>
							{selectedTask.status === "running" ? (
								<div className="terminal-live">
									<span className="status-dot status-dot--running" />
									<span>等待输出…</span>
								</div>
							) : null}
						</div>
						<div className="terminal-offset">
							<span>
								nextOffset {String(offset).padStart(6, "0")} · {selectedTask.status}
								{selectedTask.status === "running" ? " · 增量拉取 0.9s" : ""}
							</span>
							<button
								type="button"
								className="link"
								onClick={() => {
									setOffset(0);
									setOutput("");
									setPinned(true);
									void taskOutput.refetch();
								}}
							>
								继续读取 →
							</button>
						</div>
					</>
				) : (
					<div className="terminal-panel__empty">
						<TerminalSquare size={22} />
						<div>在下方输入命令开始</div>
						<Button variant="secondary" size="sm" onClick={() => commandRef.current?.focus()}>
							聚焦输入
						</Button>
						<div className="terminal-panel__layout">
							<Button variant="secondary" size="sm" onClick={() => setTasksOpen(!tasksOpen)}>
								{tasksVisible ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
								{tasksVisible ? "收起任务栏" : "展开任务栏"}
							</Button>
							<Button variant="secondary" size="sm" onClick={() => setDetailOpen(!detailOpen)}>
								{detailVisible ? <PanelRightClose size={12} /> : <PanelRightOpen size={12} />}
								{detailVisible ? "收起详情" : "展开详情"}
							</Button>
						</div>
					</div>
				)}
				<form
					className="terminal-command"
					onSubmit={(event) => {
						event.preventDefault();
						const value = command.trim();
						if (!value || start.isPending) return;
						start.mutate(value);
					}}
				>
					<label className="terminal-command__shell" title="选择执行命令的 Shell">
						<select
							value={shell}
							disabled={start.isPending}
							aria-label="终端 Shell"
							onChange={(event) => {
								const next = event.target.value as TerminalShell;
								setShell(next);
								try {
									localStorage.setItem("build.terminal.shell", next);
								} catch {
									// Ignore.
								}
							}}
						>
							{shellOptions.map((option) => (
								<option key={option} value={option}>
									{SHELL_LABELS[option]}
								</option>
							))}
						</select>
					</label>
					<span className="terminal-command__prompt">
						{shell === "powershell" ? "PS>" : shell === "cmd" ? ">" : "$"}
					</span>
					<input
						ref={commandRef}
						value={command}
						onChange={(event) => {
							setCommand(event.target.value);
							setHistoryIndex(-1);
						}}
						placeholder={`在 ${SHELL_LABELS[shell]} 中输入命令，Enter 执行`}
						aria-label="终端命令"
						spellCheck={false}
						autoComplete="off"
						disabled={start.isPending}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								const value = command.trim();
								if (value && !start.isPending) start.mutate(value);
								return;
							}
							if (event.key === "ArrowUp" && history.length > 0) {
								event.preventDefault();
								const next = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
								setHistoryIndex(next);
								setCommand(history[next] ?? "");
							}
							if (event.key === "ArrowDown" && historyIndex >= 0) {
								event.preventDefault();
								const next = historyIndex + 1;
								if (next >= history.length) {
									setHistoryIndex(-1);
									setCommand("");
								} else {
									setHistoryIndex(next);
									setCommand(history[next] ?? "");
								}
							}
							if (event.key === "c" && event.ctrlKey) {
								event.preventDefault();
								setCommand("");
								setHistoryIndex(-1);
							}
						}}
					/>
					<span className="terminal-command__hint">{start.isPending ? "运行中…" : "Enter 执行"}</span>
				</form>
			</section>

			<aside className="task-detail" aria-label="任务详情">
				<div className="task-detail__head">
					<span>任务详情</span>
					<span className="mono">{selectedTask?.id.slice(0, 8) ?? "—"}</span>
				</div>
				{selectedTask ? (
					<>
						<div className="task-detail__rows">
							<div className="kv">
								<span className="kv__k">类型</span>
								<span className="kv__v mono">{selectedTask.kind}</span>
							</div>
							{selectedTask.shell ? (
								<div className="kv">
									<span className="kv__k">Shell</span>
									<span className="kv__v mono">{SHELL_LABELS[selectedTask.shell]}</span>
								</div>
							) : null}
							<div className="kv">
								<span className="kv__k">工作目录</span>
								<span className="kv__v mono">{selectedTask.cwd}</span>
							</div>
							<div className="kv">
								<span className="kv__k">状态</span>
								<span className={`kv__v ${statusClass(selectedTask)}`}>{selectedTask.status}</span>
							</div>
							<div className="kv">
								<span className="kv__k">启动</span>
								<span className="kv__v">
									{formatTime(selectedTask.startedAt)} · 已运行{" "}
									{formatDuration(Date.now() - new Date(selectedTask.startedAt).getTime())}
								</span>
							</div>
							<div className="kv">
								<span className="kv__k">退出码</span>
								<span className="kv__v mono">{selectedTask.exitCode ?? "—"}</span>
							</div>
						</div>
						<div className="task-detail__spacer" />
						<div className="task-detail__note">关闭面板不会停止任务。清理已结束只会移除历史记录。</div>
						<div className="task-detail__actions">
							<Button
								variant="secondary"
								block
								onClick={() => {
									setOffset(0);
									setOutput("");
									setPinned(true);
									void taskOutput.refetch();
								}}
							>
								<RotateCcw size={11} />
								读取输出 (offset {offset})
							</Button>
							<Button
								variant="danger"
								block
								disabled={selectedTask.status !== "running" || kill.isPending}
								onClick={() => kill.mutate(selectedTask.id)}
							>
								<Square size={11} />
								停止任务
							</Button>
						</div>
					</>
				) : (
					<div className="task-detail__empty">
						<Trash2 size={18} />
						<span>没有选择任务</span>
					</div>
				)}
			</aside>
			{tasksVisible ? (
				<PaneResizer
					side="left"
					width={leftWidth}
					min={minLeft}
					max={maxLeftLimit}
					onResize={setLeftPref}
					onReset={() => setLeftPref(190)}
					label="调整任务栏宽度"
				/>
			) : null}
			{detailVisible ? (
				<PaneResizer
					side="right"
					width={rightWidth}
					min={minRight}
					max={maxRightLimit}
					onResize={setRightPref}
					onReset={() => setRightPref(220)}
					label="调整任务详情宽度"
				/>
			) : null}
		</div>
	);
}
