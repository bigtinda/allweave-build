import type { SessionSummary, StorageSummary, Workspace } from "@allweave/protocol";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import {
	type CSSProperties,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button, Modal, Popover, TextInput, useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { formatBytes, formatRelative } from "../../services/format.ts";
import { type SessionsFilter, useAppStore } from "../../stores/app.ts";
import { useSession } from "../chat/useSession.ts";
import { WorkbenchPanel } from "../workbench/WorkbenchPanel.tsx";
import { Conversation } from "./Conversation.tsx";

const FILTERS: Array<{ id: SessionsFilter; label: string }> = [
	{ id: "active", label: "进行中" },
	{ id: "all", label: "全部" },
	{ id: "archived", label: "归档" },
];

function storageLabel(storage: StorageSummary | undefined): {
	used: string;
	free: string;
	ratio: number;
	diskTitle: string;
} {
	if (!storage) return { used: "—", free: "—", ratio: 0, diskTitle: "" };
	const used = formatBytes(storage.totalBytes);
	const disk = storage.disk;
	if (!disk) return { used, free: "—", ratio: 0, diskTitle: "磁盘信息不可用" };
	const diskUsed = Math.max(0, disk.totalBytes - disk.freeBytes);
	return {
		used,
		free: formatBytes(disk.freeBytes),
		ratio: disk.totalBytes > 0 ? Math.min(1, diskUsed / disk.totalBytes) : 0,
		diskTitle: `磁盘已用 ${formatBytes(diskUsed)} / ${formatBytes(disk.totalBytes)}`,
	};
}

function statusText(session: SessionSummary): string {
	if (session.status === "running") return "运行中";
	if (session.status === "approval") return "等待审批";
	if (session.status === "error") return "出错";
	if (session.status === "interrupted") return "已中断";
	return "";
}

function sessionMeta(session: SessionSummary, active: boolean): { running: boolean; text: string } {
	const status = statusText(session);
	if (active && status)
		return { running: session.status === "running", text: `${status} · ${formatRelative(session.updatedAt)}` };
	const model = session.model?.name;
	return {
		running: session.status === "running",
		text: `${formatRelative(session.updatedAt)}${model ? ` · ${model}` : ""}`,
	};
}

function SessionRow({
	item,
	active,
	onSelect,
	onRename,
	onArchive,
	onRestore,
	onDelete,
}: {
	item: SessionSummary;
	active: boolean;
	onSelect: () => void;
	onRename: () => void;
	onArchive: () => void;
	onRestore: () => void;
	onDelete: () => void;
}) {
	const [menuOpen, setMenuOpen] = useState(false);
	const menuRef = useRef<HTMLButtonElement>(null);
	const meta = sessionMeta(item, active);
	return (
		<div className={`session-item ${active ? "session-item--active" : ""}`}>
			{active ? <span className="session-item__marker" /> : null}
			<button type="button" className="session-item__main" onClick={onSelect}>
				<span className="session-item__title">{item.title}</span>
				<span
					className={`session-item__meta ${
						active && item.status === "running" ? "session-item__meta--running" : ""
					} ${active && item.status === "approval" ? "session-item__meta--approval" : ""}`}
				>
					{meta.running ? <span className="status-dot status-dot--running" /> : null}
					{item.status === "approval" ? <span className="status-dot status-dot--approval" /> : null}
					<span className="truncate">{meta.text}</span>
				</span>
			</button>
			<button
				ref={menuRef}
				type="button"
				className="session-item__more"
				aria-label={`${item.title} 的会话操作`}
				onClick={() => setMenuOpen((open) => !open)}
			>
				<MoreHorizontal size={13} />
			</button>
			<Popover open={menuOpen} onClose={() => setMenuOpen(false)} anchor={menuRef} width={160} align="end">
				<button
					type="button"
					className="pop__item"
					onClick={() => {
						setMenuOpen(false);
						onRename();
					}}
				>
					<Pencil size={12} />
					重命名
				</button>
				<button
					type="button"
					className="pop__item"
					onClick={() => {
						setMenuOpen(false);
						if (item.archivedAt) onRestore();
						else onArchive();
					}}
				>
					{item.archivedAt ? <ArchiveRestore size={12} /> : <Archive size={12} />}
					{item.archivedAt ? "恢复会话" : "归档会话"}
				</button>
				<div className="pop__sep" />
				<button
					type="button"
					className="pop__item pop__item--danger"
					onClick={() => {
						setMenuOpen(false);
						onDelete();
					}}
				>
					<Trash2 size={12} />
					删除会话
				</button>
			</Popover>
		</div>
	);
}

export function SessionsView({
	workspace,
	workspaceId,
	sessions,
	sessionsLoading,
	storage,
	selectedSessionId,
	onSelectSession,
	onCreateSession,
	onOpenFile,
	creating,
	leftOpen,
	rightOpen,
	viewportWidth,
	openRequest,
	onOpenSettings,
}: {
	workspace: Workspace | undefined;
	workspaceId: string;
	sessions: SessionSummary[];
	sessionsLoading: boolean;
	storage: StorageSummary | undefined;
	selectedSessionId: string;
	onSelectSession: (id: string) => void;
	onCreateSession: () => void;
	onOpenFile: (path: string) => void;
	creating: boolean;
	leftOpen: boolean;
	rightOpen: boolean;
	viewportWidth: number;
	openRequest?: { path: string; id: number };
	onOpenSettings: () => void;
}) {
	const panelWidths = useAppStore((state) => state.panelWidths);
	const setPanelWidth = useAppStore((state) => state.setPanelWidth);
	const setPanel = useAppStore((state) => state.setPanel);
	const [dragging, setDragging] = useState<"left" | "right" | null>(null);
	const [workbenchExpanded, setWorkbenchExpanded] = useState(false);
	const dragRef = useRef<{ side: "left" | "right"; startX: number; startWidth: number } | null>(null);
	const focus = rightOpen && viewportWidth < 1400;
	const expanded = rightOpen && !focus && workbenchExpanded;
	useEffect(() => {
		if (!rightOpen) setWorkbenchExpanded(false);
	}, [rightOpen]);
	const leftWidth = Math.min(360, Math.max(180, panelWidths.left));
	const maxRight = Math.max(560, Math.min(1000, viewportWidth - (leftOpen ? leftWidth : 0) - 440));
	const rightWidth = Math.min(maxRight, Math.max(560, panelWidths.right));
	const maxLeft = expanded ? 360 : Math.max(180, Math.min(360, viewportWidth - 440 - (rightOpen ? rightWidth : 0)));
	const viewStyle = {
		"--left-w": leftOpen ? `${leftWidth}px` : "0px",
		"--right-w": rightOpen ? `${rightWidth}px` : "0px",
	} as CSSProperties;

	const startResize = (side: "left" | "right", event: ReactPointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		dragRef.current = {
			side,
			startX: event.clientX,
			startWidth: side === "left" ? leftWidth : rightWidth,
		};
		setDragging(side);
		event.currentTarget.setPointerCapture(event.pointerId);
	};

	const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag) return;
		if (drag.side === "left") {
			setPanelWidth("left", Math.min(maxLeft, Math.max(180, drag.startWidth + event.clientX - drag.startX)));
			return;
		}
		const max = Math.max(560, Math.min(1000, viewportWidth - (leftOpen ? leftWidth : 0) - 440));
		setPanelWidth("right", Math.min(max, Math.max(560, drag.startWidth - (event.clientX - drag.startX))));
	};

	const endResize = () => {
		dragRef.current = null;
		setDragging(null);
	};
	const [filter, setFilter] = useState<SessionsFilter>("active");
	const scoped = useMemo(
		() =>
			sessions
				.filter((session) => session.workspaceId === workspaceId && session.purpose !== "plugin-development")
				.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
		[sessions, workspaceId],
	);
	const activeSessions = useMemo(() => scoped.filter((session) => !session.archivedAt), [scoped]);
	const archivedSessions = useMemo(() => scoped.filter((session) => Boolean(session.archivedAt)), [scoped]);
	const visible = filter === "archived" ? archivedSessions : filter === "all" ? scoped : activeSessions;
	const { data: session, isLoading, error, refetch } = useSession(selectedSessionId || undefined);
	const storageInfo = storageLabel(storage);
	const client = useQueryClient();
	const toast = useToast();
	const [renameTarget, setRenameTarget] = useState<SessionSummary>();
	const [renameValue, setRenameValue] = useState("");
	const [deleteTarget, setDeleteTarget] = useState<SessionSummary>();
	const invalidate = async (id?: string) => {
		await client.invalidateQueries({ queryKey: ["sessions"] });
		if (id) await client.invalidateQueries({ queryKey: ["session", id] });
	};
	const rename = useMutation({
		mutationFn: (input: { id: string; title: string }) =>
			api<SessionSummary>(`/sessions/${input.id}`, { title: input.title }, "PATCH"),
		onSuccess: async (_data, input) => {
			await invalidate(input.id);
			setRenameTarget(undefined);
			toast.push("会话已重命名");
		},
		onError: (failure) => toast.push(errorMessage(failure), "error"),
	});
	const archive = useMutation({
		mutationFn: (input: { id: string; restore: boolean }) =>
			api(`/sessions/${input.id}/${input.restore ? "restore" : "archive"}`, {}),
		onSuccess: async (_data, input) => {
			await invalidate(input.id);
			if (selectedSessionId === input.id) onSelectSession("");
			toast.push(input.restore ? "会话已恢复" : "会话已归档");
		},
		onError: (failure) => toast.push(errorMessage(failure), "error"),
	});
	const remove = useMutation({
		mutationFn: (id: string) => api(`/sessions/${id}`, undefined, "DELETE"),
		onSuccess: async (_data, id) => {
			await invalidate();
			if (selectedSessionId === id) onSelectSession("");
			setDeleteTarget(undefined);
			toast.push("会话已删除");
		},
		onError: (failure) => toast.push(errorMessage(failure), "error"),
	});

	return (
		<div
			className={`view-surface sessions-view ${leftOpen ? "" : "is-left-collapsed"} ${
				rightOpen ? "" : "is-right-collapsed"
			} ${focus ? "is-workbench-focus" : ""} ${expanded ? "is-workbench-expanded" : ""} ${
				dragging ? "is-resizing" : ""
			}`}
			style={viewStyle}
		>
			<aside className="session-rail" aria-label="会话列表">
				<div className="session-rail__head">
					<div className="session-rail__title">
						<span>会话</span>
						<span className="session-rail__count">{activeSessions.length}</span>
					</div>
					<button
						type="button"
						className="session-rail__new"
						aria-label="新建会话"
						title="新建会话"
						onClick={onCreateSession}
						disabled={creating || !workspaceId}
					>
						<Plus size={15} />
					</button>
				</div>
				<div className="session-rail__filters" role="tablist">
					{FILTERS.map((item) => (
						<button
							key={item.id}
							type="button"
							role="tab"
							aria-selected={filter === item.id}
							className={`session-filter ${filter === item.id ? "session-filter--active" : ""}`}
							onClick={() => setFilter(item.id)}
						>
							{item.label}
						</button>
					))}
				</div>
				<div className="session-rail__list">
					{sessionsLoading && scoped.length === 0 ? (
						<div className="session-rail__loading">
							<span className="spinner" /> 正在载入…
						</div>
					) : visible.length === 0 ? (
						<div className="session-rail__empty">
							<Archive size={18} />
							<span>{filter === "archived" ? "暂无归档会话" : "还没有会话"}</span>
							{filter !== "archived" ? (
								<button type="button" className="link" onClick={onCreateSession} disabled={creating}>
									新建会话
								</button>
							) : null}
						</div>
					) : (
						visible.map((item) => (
							<SessionRow
								key={item.id}
								item={item}
								active={item.id === selectedSessionId}
								onSelect={() => onSelectSession(item.id)}
								onRename={() => {
									setRenameTarget(item);
									setRenameValue(item.title);
								}}
								onArchive={() => archive.mutate({ id: item.id, restore: false })}
								onRestore={() => archive.mutate({ id: item.id, restore: true })}
								onDelete={() => setDeleteTarget(item)}
							/>
						))
					)}
				</div>
				<div className="session-rail__storage">
					<div className="session-rail__storage-row">
						<span>本地存储</span>
						<span className="mono">{storageInfo.used} 已用</span>
					</div>
					<div className="session-rail__storage-row session-rail__storage-row--muted">
						<span>磁盘可用</span>
						<span className="mono">{storageInfo.free}</span>
					</div>
					<div className="storage-track" aria-hidden="true" title={storageInfo.diskTitle}>
						<div className="storage-fill" style={{ width: `${Math.max(2, storageInfo.ratio * 100)}%` }} />
					</div>
				</div>
			</aside>
			<Conversation
				session={session}
				sessionId={selectedSessionId}
				loading={isLoading}
				error={error}
				onOpenFile={onOpenFile}
				onNewSession={onCreateSession}
				onRetry={() => void refetch()}
			/>
			<WorkbenchPanel
				workspace={workspace}
				workspaceId={workspaceId}
				sessionId={selectedSessionId}
				sessions={sessions}
				focus={focus}
				expanded={expanded}
				openRequest={openRequest}
				onToggleExpanded={() => setWorkbenchExpanded((value) => !value)}
				onBack={() => setPanel("sessions", "right", false)}
				onNewSession={onCreateSession}
				onOpenSession={onSelectSession}
				onOpenSettings={onOpenSettings}
			/>
			{leftOpen && !focus ? (
				<hr
					className="panel-resizer panel-resizer--left"
					style={{ left: leftWidth - 3 }}
					tabIndex={0}
					aria-orientation="vertical"
					aria-label="调整会话栏宽度"
					aria-valuenow={leftWidth}
					aria-valuemin={180}
					aria-valuemax={maxLeft}
					onPointerDown={(event) => startResize("left", event)}
					onPointerMove={moveResize}
					onPointerUp={endResize}
					onPointerCancel={endResize}
					onDoubleClick={() => setPanelWidth("left", 232)}
					onKeyDown={(event) => {
						if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
						event.preventDefault();
						const delta = event.key === "ArrowRight" ? 16 : -16;
						setPanelWidth("left", Math.min(maxLeft, Math.max(180, leftWidth + delta)));
					}}
				/>
			) : null}
			{rightOpen && !focus && !expanded ? (
				<hr
					className="panel-resizer panel-resizer--right"
					style={{ right: rightWidth - 3 }}
					tabIndex={0}
					aria-orientation="vertical"
					aria-label="调整工作台宽度"
					aria-valuenow={rightWidth}
					aria-valuemin={560}
					aria-valuemax={maxRight}
					onPointerDown={(event) => startResize("right", event)}
					onPointerMove={moveResize}
					onPointerUp={endResize}
					onPointerCancel={endResize}
					onDoubleClick={() => setPanelWidth("right", 760)}
					onKeyDown={(event) => {
						if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
						event.preventDefault();
						const delta = event.key === "ArrowLeft" ? 16 : -16;
						setPanelWidth("right", Math.min(maxRight, Math.max(560, rightWidth + delta)));
					}}
				/>
			) : null}
			<Modal
				open={Boolean(renameTarget)}
				onClose={() => setRenameTarget(undefined)}
				title="重命名会话"
				footer={
					<>
						<Button variant="secondary" onClick={() => setRenameTarget(undefined)}>
							取消
						</Button>
						<Button
							variant="primary"
							disabled={!renameValue.trim() || rename.isPending || !renameTarget}
							onClick={() => {
								if (!renameTarget) return;
								rename.mutate({ id: renameTarget.id, title: renameValue.trim() });
							}}
						>
							保存
						</Button>
					</>
				}
			>
				<TextInput
					value={renameValue}
					onChange={(event) => setRenameValue(event.target.value)}
					maxLength={120}
					placeholder="会话名称"
				/>
			</Modal>
			<Modal
				open={Boolean(deleteTarget)}
				onClose={() => setDeleteTarget(undefined)}
				title="删除这个会话？"
				footer={
					<>
						<Button variant="secondary" onClick={() => setDeleteTarget(undefined)}>
							取消
						</Button>
						<Button
							variant="danger-solid"
							disabled={remove.isPending}
							onClick={() => {
								if (deleteTarget) remove.mutate(deleteTarget.id);
							}}
						>
							删除
						</Button>
					</>
				}
			>
				<div className="discard-dialog">
					删除后无法恢复，<span className="mono">{deleteTarget?.title}</span> 的对话记录与审批历史会从本机移除。
				</div>
			</Modal>
		</div>
	);
}
