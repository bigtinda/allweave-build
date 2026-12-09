import type { ChatMessage, ChatToolResult, SessionDetail, ToolCall } from "@allweave/protocol";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	ArrowUpRight,
	ChevronDown,
	ChevronRight,
	Copy,
	FileText,
	GitBranch,
	GitFork,
	Octagon,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
	RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BuildMark } from "../../components/BuildMark.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { IconButton, useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { formatTime } from "../../services/format.ts";
import { useAppStore } from "../../stores/app.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Composer } from "./Composer.tsx";
import { ToolCard, toolDiffStat, toolLabel } from "./ToolCard.tsx";

const DIFF_TOOL_NAMES = new Set(["write", "write_file", "edit", "edit_file", "multi_edit", "apply_patch", "patch"]);

const STATUS_LABELS: Record<string, string> = {
	running: "运行中",
	approval: "等待审批",
	idle: "空闲",
	error: "出错",
	interrupted: "已中断",
};

function statusTone(status: string): string {
	if (status === "running") return "pill--running pill--outline";
	if (status === "approval") return "pill--warn";
	if (status === "error") return "pill--danger";
	if (status === "interrupted") return "pill--quiet";
	return "pill--idle";
}

function _isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

type DisplayMessage =
	| { kind: "user"; message: ChatMessage }
	| { kind: "assistant"; final: ChatMessage; intermediates: ChatMessage[] };

/** Group one run's intermediate assistant turns and its final answer into a single block. */
function visibleMessages(messages: ChatMessage[], active: boolean): DisplayMessage[] {
	const out: DisplayMessage[] = [];
	let group: ChatMessage[] = [];
	const flush = () => {
		if (!group.length) return;
		const final = group[group.length - 1]!;
		const seen = new Set<string>();
		const intermediates = group.slice(0, -1).filter((message) => {
			const text = message.text.trim();
			if (!text || text === final.text.trim() || seen.has(text)) return false;
			seen.add(text);
			return true;
		});
		out.push({ kind: "assistant", final, intermediates });
		group = [];
	};
	for (const [index, message] of messages.entries()) {
		if (
			message.role === "assistant" &&
			!message.text.trim() &&
			!message.thinking?.trim() &&
			!message.toolCalls?.length &&
			!message.changedFiles?.length &&
			!(active && !message.complete && index === messages.length - 1)
		) {
			continue;
		}
		if (message.role === "assistant") {
			group.push(message);
			continue;
		}
		flush();
		out.push({ kind: "user", message });
	}
	flush();
	return out;
}

function syntheticTool(
	call: { id: string; name: string; input: unknown },
	result: ChatToolResult | undefined,
	timestamp: string,
): ToolCall {
	return {
		id: call.id,
		name: call.name,
		input: call.input,
		...(result?.output !== undefined ? { output: result.output } : {}),
		status: result ? (result.isError ? "failed" : "completed") : "running",
		startedAt: timestamp,
	};
}

function MessageBody({
	message,
	session,
	onOpenFile,
	onBranch,
	branching,
	orphanTools,
	intermediates = [],
}: {
	message: ChatMessage;
	session: SessionDetail;
	onOpenFile: (path: string) => void;
	onBranch: (messageId: string) => void;
	branching: boolean;
	orphanTools?: ToolCall[];
	intermediates?: ChatMessage[];
}) {
	const toolById = useMemo(() => new Map(session.tools.map((tool) => [tool.id, tool])), [session.tools]);
	const group = useMemo(() => [...intermediates, message], [intermediates, message]);
	const resultById = useMemo(
		() =>
			new Map(
				group.flatMap((entry) =>
					(entry.toolResults ?? []).map((result): [string, ChatToolResult] => [result.toolCallId, result]),
				),
			),
		[group],
	);
	const calls = useMemo(() => {
		const seen = new Set<string>();
		return group.flatMap((entry) =>
			(entry.toolCalls ?? []).filter((call) => {
				if (seen.has(call.id)) return false;
				seen.add(call.id);
				return true;
			}),
		);
	}, [group]);
	const thinking = useMemo(
		() =>
			group
				.map((entry) => entry.thinking?.trim())
				.filter((text): text is string => Boolean(text))
				.join("\n\n"),
		[group],
	);
	const processTexts = useMemo(
		() =>
			intermediates
				.map((entry) => entry.text.trim())
				.filter((text) => text.length > 0 && text !== message.text.trim()),
		[intermediates, message.text],
	);
	const changedFiles = useMemo(() => [...new Set(group.flatMap((entry) => entry.changedFiles ?? []))], [group]);
	const extraTools = orphanTools ?? [];
	const running =
		(session.status === "running" || session.status === "approval") &&
		(calls.some((call) => !resultById.has(call.id)) || extraTools.some((tool) => tool.status === "running"));
	const hasProcess = Boolean(thinking) || calls.length > 0 || extraTools.length > 0 || processTexts.length > 0;
	const streaming =
		message.role === "assistant" &&
		!message.complete &&
		(session.status === "running" || session.status === "approval");
	const terminal = !streaming;
	const [changesOpen, setChangesOpen] = useState(true);
	const toast = useToast();
	const changeStats = useMemo(() => {
		let added = 0;
		let deleted = 0;
		for (const call of calls) {
			if (!DIFF_TOOL_NAMES.has(call.name)) continue;
			const tool = toolById.get(call.id) ?? syntheticTool(call, resultById.get(call.id), message.timestamp);
			const stats = toolDiffStat(tool, resultById.get(call.id));
			added += stats.added ?? 0;
			deleted += stats.deleted ?? 0;
		}
		return added || deleted ? { added, deleted } : undefined;
	}, [calls, message.timestamp, resultById, toolById]);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(message.text);
			toast.push("已复制回复");
		} catch {
			toast.push("复制失败", "error");
		}
	};
	return (
		<div className={`msg ${message.role === "user" ? "msg--user" : "msg--assistant"}`}>
			<div className="msg__meta">
				{message.role === "assistant" ? (
					<span className="msg__agent">
						<BuildMark size={11} />
						<span>Build</span>
						<span className="msg__dot">·</span>
						<span>{session.accessMode}</span>
					</span>
				) : (
					<span className="msg__author">你</span>
				)}
				{message.role === "user" ? <span className="msg__time">{formatTime(message.timestamp)}</span> : null}
			</div>
			{hasProcess ? (
				<details className="msg__process">
					<summary className="msg__process-summary">
						<ChevronRight size={11} className="msg__process-chevron" />
						<span>处理过程</span>
						<span className="msg__process-meta">
							{calls.length + extraTools.length ? `${calls.length + extraTools.length} 个步骤` : "分析"}
						</span>
						{running ? <span className="msg__process-live">运行中</span> : null}
					</summary>
					<div className="msg__process-body">
						{thinking ? <div className="msg__thinking-body">{thinking}</div> : null}
						{processTexts.map((text, index) => (
							<div className="msg__process-output" key={`${message.id}:process:${index}`}>
								<Markdown text={text} />
							</div>
						))}
						{calls.length || extraTools.length ? (
							<div className="msg__tools">
								{calls.map((call) => {
									const rawTool =
										toolById.get(call.id) ?? syntheticTool(call, resultById.get(call.id), message.timestamp);
									const tool =
										terminal && !resultById.has(call.id)
											? { ...rawTool, status: "failed" as const }
											: rawTool;
									return (
										<ToolCard
											key={call.id}
											tool={tool}
											result={resultById.get(call.id)}
											onOpenFile={onOpenFile}
										/>
									);
								})}
								{extraTools.map((rawTool) => {
									const tool =
										terminal && rawTool.status === "running"
											? { ...rawTool, status: "failed" as const }
											: rawTool;
									return <ToolCard key={rawTool.id} tool={tool} onOpenFile={onOpenFile} />;
								})}
							</div>
						) : null}
					</div>
				</details>
			) : null}
			{message.text ? (
				<div className="msg__content">
					<Markdown text={message.text} />
					{streaming ? <span className="msg__caret" aria-hidden="true" /> : null}
				</div>
			) : streaming ? (
				<div className="msg__content msg__content--pending">
					<span className="status-dot status-dot--running" />
					<span>正在生成…</span>
				</div>
			) : null}
			{message.images?.length ? (
				<div className="msg__images">
					{message.images.map((image) =>
						image.path ? (
							<img
								key={image.path}
								src={`/api/sessions/${session.id}/images?path=${encodeURIComponent(image.path)}`}
								alt={image.name}
								loading="lazy"
							/>
						) : null,
					)}
				</div>
			) : null}
			{changedFiles.length ? (
				<div className="msg__changes-card">
					<button
						type="button"
						className="msg__changes-head"
						aria-expanded={changesOpen}
						onClick={() => setChangesOpen((value) => !value)}
					>
						<span className="msg__changes-icon">
							<FileText size={14} />
						</span>
						<span className="msg__changes-title">已编辑 {changedFiles.length} 个文件</span>
						{changeStats ? (
							<span className="msg__changes-stats">
								<span className="delta delta--add">+{changeStats.added}</span>
								<span className="delta delta--del">-{changeStats.deleted}</span>
							</span>
						) : null}
						<span className="msg__changes-grow" />
						<ChevronDown size={12} className={changesOpen ? "msg__changes-chevron--open" : ""} />
					</button>
					{changesOpen ? (
						<div className="msg__changes-list">
							{changedFiles.map((path) => (
								<button key={path} type="button" className="msg__change-row" onClick={() => onOpenFile(path)}>
									<FileText size={11} />
									<span>{path}</span>
								</button>
							))}
						</div>
					) : null}
				</div>
			) : null}
			{message.error ? <div className="msg__error">{message.error}</div> : null}
			{message.role === "assistant" && terminal && message.text.trim() ? (
				<div className="msg__footer">
					<button type="button" className="msg__footer-action" onClick={() => void copy()}>
						<Copy size={11} />
						复制
					</button>
					<button
						type="button"
						className="msg__footer-action"
						disabled={branching}
						onClick={() => onBranch(message.id)}
					>
						<GitFork size={11} />
						分支
					</button>
					<span className="msg__footer-time">{formatTime(message.timestamp)}</span>
				</div>
			) : null}
		</div>
	);
}

function ActivityLine({ session }: { session: SessionDetail }) {
	const runningTool = session.tools.find((tool) => tool.status === "running");
	if (session.approvals.length) {
		return (
			<div className="activity-line">
				<span className="status-dot status-dot--running" />
				<span>正在等待审批，已排队 {session.approvals.length} 个工具调用</span>
			</div>
		);
	}
	if (session.status === "running") {
		return (
			<div className="activity-line">
				<span className="status-dot status-dot--running" />
				<span>{runningTool ? `正在${toolLabel(runningTool.name)}…` : "Build 正在思考…"}</span>
			</div>
		);
	}
	return null;
}

export function Conversation({
	session,
	sessionId,
	loading,
	error,
	onOpenFile,
	onNewSession,
	onRetry,
}: {
	session: SessionDetail | undefined;
	sessionId: string;
	loading: boolean;
	error?: unknown;
	onOpenFile: (path: string) => void;
	onNewSession: () => void;
	onRetry: () => void;
}) {
	const client = useQueryClient();
	const toast = useToast();
	const openTool = useAppStore((state) => state.openTool);
	const setPanel = useAppStore((state) => state.setPanel);
	const panels = useAppStore((state) => state.panels.sessions);
	const scrollRef = useRef<HTMLDivElement>(null);
	const [pinned, setPinned] = useState(true);
	const retry = useMutation({
		mutationFn: (mode: "same-turn" | "continue") => api(`/sessions/${sessionId}/retry`, { mode }),
		onSuccess: () => void client.invalidateQueries({ queryKey: ["session", sessionId] }),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const branch = useMutation({
		mutationFn: (messageId: string) => api<SessionDetail>(`/sessions/${sessionId}/branch`, { messageId }),
		onSuccess: (detail) => {
			client.setQueryData(["session", sessionId], detail);
			void client.invalidateQueries({ queryKey: ["sessions"] });
			toast.push("已从该回复创建分支");
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const referenced = new Set<string>();
	for (const message of session?.messages ?? []) for (const call of message.toolCalls ?? []) referenced.add(call.id);
	const orphanTools = (session?.tools ?? []).filter((tool) => !referenced.has(tool.id));
	const active = session?.status === "running" || session?.status === "approval";
	const messages = useMemo(() => visibleMessages(session?.messages ?? [], active), [session?.messages, active]);
	const lastAssistantId = [...messages].reverse().find((entry) => entry.kind === "assistant")?.final.id;

	const lastMessage = session?.messages.at(-1);
	const lastUserId = lastMessage?.role === "user" ? lastMessage.id : "";
	const scrollKey = [
		session?.messages.length ?? 0,
		session?.approvals.length ?? 0,
		session?.tools.length ?? 0,
		lastMessage?.text.length ?? 0,
		session?.tools.at(-1)?.output ? String(session.tools.at(-1)?.output).length : 0,
		session?.status ?? "",
	].join("|");
	useEffect(() => {
		if (lastUserId) setPinned(true);
	}, [lastUserId]);
	useEffect(() => {
		if (!pinned || !scrollKey) return;
		const element = scrollRef.current;
		if (!element) return;
		element.scrollTop = element.scrollHeight;
	}, [pinned, scrollKey]);

	if (!sessionId) {
		return (
			<section className="conversation conversation--empty">
				<div className="conversation__placeholder">
					<div className="conversation__placeholder-mark">
						<BuildMark size={28} />
					</div>
					<div className="conversation__placeholder-title">开始一个新的会话</div>
					<div className="conversation__placeholder-text">
						让 Build 读取项目、修改代码并运行命令。所有改动都在当前工作区内可见。
					</div>
					<button type="button" className="btn btn--primary" onClick={onNewSession}>
						新建会话
					</button>
				</div>
			</section>
		);
	}

	if (loading && !session) {
		return (
			<section className="conversation conversation--empty">
				<div className="conversation__placeholder">
					<div className="loading-line">
						<span className="spinner" /> 正在载入会话…
					</div>
				</div>
			</section>
		);
	}

	if (!session) {
		return (
			<section className="conversation conversation--empty">
				<div className="conversation__placeholder">
					<div className="conversation__placeholder-title">
						{error ? "无法加载这个会话" : "会话不存在或已被删除"}
					</div>
					{error ? (
						<div className="conversation__placeholder-text">
							{error instanceof Error ? error.message : String(error)}
						</div>
					) : null}
					<div style={{ display: "flex", gap: 8 }}>
						{error ? (
							<button type="button" className="btn btn--secondary" onClick={onRetry}>
								重试
							</button>
						) : null}
						<button type="button" className="btn btn--secondary" onClick={onNewSession}>
							新建会话
						</button>
					</div>
				</div>
			</section>
		);
	}

	return (
		<section className="conversation">
			<header className="conversation__head">
				<div className="conversation__title-group">
					<h1 className="conversation__title">{session.title}</h1>
					<span className={`pill ${statusTone(session.status)}`}>
						{STATUS_LABELS[session.status] ?? session.status}
					</span>
				</div>
				<div className="conversation__head-actions">
					<IconButton
						label={panels.left ? "收起会话栏" : "展开会话栏"}
						onClick={() => setPanel("sessions", "left", !panels.left)}
					>
						{panels.left ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
					</IconButton>
					<IconButton
						label={panels.right ? "收起工作台" : "展开工作台"}
						onClick={() => setPanel("sessions", "right", !panels.right)}
					>
						{panels.right ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
					</IconButton>
					<span className="topbar__action-sep" aria-hidden="true" />
					<IconButton
						label="在 Git 中查看变更"
						onClick={() => {
							setPanel("sessions", "right", true);
							openTool("git");
						}}
					>
						<GitBranch size={14} />
					</IconButton>
				</div>
			</header>
			<div
				ref={scrollRef}
				className="conversation__scroll"
				onScroll={(event) => {
					const element = event.currentTarget;
					const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
					setPinned(distance < 48);
				}}
			>
				<div
					className={`messages ${
						session.messages.length === 0 && !session.approvals.length && session.status !== "running"
							? "messages--centered"
							: ""
					}`}
				>
					{session.messages.length === 0 && !session.approvals.length && session.status !== "running" ? (
						<div className="conversation__intro">
							<div className="conversation__intro-mark">
								<BuildMark size={20} />
							</div>
							<div>
								<div className="conversation__intro-title">准备好开始</div>
								<div className="conversation__intro-text">
									描述你要改动的目标。Build 会先读取必要的文件，再按批处理每个改动。
								</div>
							</div>
						</div>
					) : null}
					{messages.map((entry) =>
						entry.kind === "user" ? (
							<MessageBody
								key={entry.message.id}
								message={entry.message}
								session={session}
								onOpenFile={onOpenFile}
								onBranch={(messageId) => branch.mutate(messageId)}
								branching={branch.isPending}
							/>
						) : (
							<MessageBody
								key={entry.final.id}
								message={entry.final}
								intermediates={entry.intermediates}
								session={session}
								onOpenFile={onOpenFile}
								onBranch={(messageId) => branch.mutate(messageId)}
								branching={branch.isPending}
								orphanTools={entry.final.id === lastAssistantId ? orphanTools : undefined}
							/>
						),
					)}
					{!lastAssistantId && orphanTools.length ? (
						<details className="msg__process">
							<summary className="msg__process-summary">
								<ChevronRight size={11} className="msg__process-chevron" />
								<span>处理过程</span>
								<span className="msg__process-meta">{orphanTools.length} 个步骤</span>
							</summary>
							<div className="msg__process-body">
								<div className="msg__tools">
									{orphanTools.map((tool) => (
										<ToolCard key={tool.id} tool={tool} onOpenFile={onOpenFile} />
									))}
								</div>
							</div>
						</details>
					) : null}
					{session.approvals.map((approval) => (
						<ApprovalCard key={approval.id} sessionId={session.id} approval={approval} />
					))}
					<ActivityLine session={session} />
					{session.failure ? (
						<div className="failure-card">
							<div className="failure-card__head">
								<Octagon size={14} />
								<span>本轮执行中断</span>
							</div>
							<div className="failure-card__text">{session.failure.message}</div>
							<div className="failure-card__actions">
								{session.failure.retryable && session.failure.sameTurnSafe ? (
									<button
										type="button"
										className="btn btn--secondary btn--sm"
										onClick={() => retry.mutate("same-turn")}
										disabled={retry.isPending}
									>
										<RotateCcw size={11} /> 重试本轮
									</button>
								) : null}
								{session.failure.canContinue ? (
									<button
										type="button"
										className="btn btn--secondary btn--sm"
										onClick={() => retry.mutate("continue")}
										disabled={retry.isPending}
									>
										<ArrowUpRight size={11} /> 继续执行
									</button>
								) : null}
							</div>
						</div>
					) : null}
				</div>
				{!pinned ? (
					<button
						type="button"
						className="scroll-to-bottom"
						onClick={() => {
							setPinned(true);
							const element = scrollRef.current;
							if (element) element.scrollTop = element.scrollHeight;
						}}
					>
						回到最新
					</button>
				) : null}
			</div>
			<Composer session={session} />
		</section>
	);
}
