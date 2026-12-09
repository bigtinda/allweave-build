import type { GitChange, GitChanges, GitDiff, Workspace } from "@allweave/protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	GitBranch,
	GitCommitHorizontal,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
	RefreshCw,
} from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { DiffView } from "../../components/DiffView.tsx";
import {
	clampPaneWidth,
	PaneResizer,
	useElementWidth,
	useStoredPaneOpen,
	useStoredPaneWidth,
} from "../../components/PaneResizer.tsx";
import { Button, IconButton, Modal, Spinner, useToast } from "../../components/ui.tsx";
import { useWorkspaceEvents } from "../../hooks/useWorkspaceEvents.ts";
import { api, errorMessage } from "../../services/api.ts";
import { formatRelative, languageForPath, shortSha } from "../../services/format.ts";

interface CommitSummary {
	sha: string;
	parents: string[];
	refs: string[];
	author: string;
	authorTime: string;
	subject: string;
}

interface CommitDetail extends CommitSummary {
	body: string;
	files: Array<{ path: string; status: string; diff: string }>;
}

type Selected = { path: string; staged: boolean; untracked?: boolean };

function statusLetter(change: GitChange, staged: boolean): string {
	const value = staged ? change.index : change.working;
	if (value === "?") return "?";
	if (value === "A") return "A";
	if (value === "D") return "D";
	if (value === "R") return "R";
	if (value === "C") return "C";
	if (value === "U" || change.conflict) return "U";
	if (value === "M" || value === "T") return "M";
	return value === " " ? "" : value;
}

function statusClass(letter: string): string {
	if (letter === "A") return "git-status--add";
	if (letter === "D") return "git-status--del";
	if (letter === "?") return "git-status--new";
	if (letter === "U") return "git-status--conflict";
	return "git-status--mod";
}

function untrackedDiff(path: string, content: string): string {
	const lines = content.split("\n");
	return [`--- /dev/null`, `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join(
		"\n",
	);
}

export function GitView({
	workspaceId,
	workspace,
	leftOpen,
	rightOpen,
}: {
	workspaceId: string;
	workspace: Workspace | undefined;
	leftOpen: boolean;
	rightOpen: boolean;
}) {
	const client = useQueryClient();
	const toast = useToast();
	const [selected, setSelected] = useState<Selected | undefined>();
	const [message, setMessage] = useState("");
	const [historyOpen, setHistoryOpen] = useState(false);
	const [detailSha, setDetailSha] = useState<string | undefined>();
	const [branchOpen, setBranchOpen] = useState<"switch" | "create" | undefined>();
	const [branchName, setBranchName] = useState("");
	const [discardTarget, setDiscardTarget] = useState<Selected | undefined>();
	const [discardStaged, setDiscardStaged] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const containerWidth = useElementWidth(rootRef);
	const [leftPref, setLeftPref] = useStoredPaneWidth("git.left", 210);
	const [rightPref, setRightPref] = useStoredPaneWidth("git.right", 220);
	const [changesOpen, setChangesOpen] = useStoredPaneOpen("git.changes", true);
	const [commitOpen, setCommitOpen] = useStoredPaneOpen("git.commit", true);
	const changesVisible = leftOpen && changesOpen;
	const commitVisible = rightOpen && commitOpen;
	const container = containerWidth || 760;
	const minCenter = 220;
	const minLeft = 160;
	const minRight = 180;
	const maxLeftLimit = Math.max(minLeft, Math.min(380, container - minRight - minCenter));
	const leftWidth = clampPaneWidth(leftPref, minLeft, maxLeftLimit);
	const maxRightLimit = Math.max(minRight, Math.min(360, container - leftWidth - minCenter));
	const rightWidth = clampPaneWidth(rightPref, minRight, maxRightLimit);
	const paneStyle = {
		"--left-w": changesVisible ? `${leftWidth}px` : "0px",
		"--right-w": commitVisible ? `${rightWidth}px` : "0px",
	} as CSSProperties;

	const changes = useQuery({
		queryKey: ["git", workspaceId],
		enabled: Boolean(workspaceId),
		queryFn: () => api<GitChanges>(`/workspaces/${workspaceId}/git`),
	});
	const staged = useMemo(
		() => (changes.data?.files ?? []).filter((file) => file.index !== " " && file.index !== "?"),
		[changes.data],
	);
	const working = useMemo(() => (changes.data?.files ?? []).filter((file) => file.working !== " "), [changes.data]);
	const untracked = useMemo(() => (changes.data?.files ?? []).filter((file) => file.index === "?"), [changes.data]);
	const total = changes.data?.files.length ?? 0;

	useEffect(() => {
		if (selected || !changes.data) return;
		const firstStaged = staged[0];
		const firstWorking = working[0];
		if (firstStaged) setSelected({ path: firstStaged.path, staged: true });
		else if (firstWorking)
			setSelected({ path: firstWorking.path, staged: false, untracked: firstWorking.index === "?" });
	}, [changes.data, selected, staged, working]);

	const diff = useQuery({
		queryKey: ["git-diff", workspaceId, selected?.path, selected?.staged],
		enabled: Boolean(workspaceId && selected),
		queryFn: async () => {
			if (!selected) throw new Error("没有选择文件");
			const result = await api<GitDiff>(
				`/workspaces/${workspaceId}/git/diff?path=${encodeURIComponent(selected.path)}&staged=${selected.staged ? "true" : "false"}`,
			);
			if (!result.text.trim() && selected.untracked) {
				const file = await api<{ content: string }>(
					`/workspaces/${workspaceId}/file?path=${encodeURIComponent(selected.path)}&preview=true`,
				);
				return { text: untrackedDiff(selected.path, file.content), binary: false };
			}
			return result;
		},
	});

	const log = useQuery({
		queryKey: ["git-log", workspaceId],
		enabled: Boolean(workspaceId) && !changes.isError,
		queryFn: () => api<{ commits: CommitSummary[]; hasMore: boolean }>(`/workspaces/${workspaceId}/git/log?limit=12`),
	});
	const history = useQuery({
		queryKey: ["git-history", workspaceId],
		enabled: historyOpen,
		queryFn: () =>
			api<{ commits: CommitSummary[]; hasMore: boolean }>(`/workspaces/${workspaceId}/git/log?limit=100`),
	});
	const detail = useQuery({
		queryKey: ["git-show", workspaceId, detailSha],
		enabled: Boolean(workspaceId && detailSha),
		queryFn: () => api<CommitDetail>(`/workspaces/${workspaceId}/git/show?sha=${detailSha}`),
	});

	useWorkspaceEvents(workspaceId, () => {
		void changes.refetch();
		void log.refetch();
		void diff.refetch();
	});

	const invalidate = async () => {
		await Promise.all([
			client.invalidateQueries({ queryKey: ["git", workspaceId] }),
			client.invalidateQueries({ queryKey: ["git-log", workspaceId] }),
			client.invalidateQueries({ queryKey: ["tree", workspaceId] }),
			client.invalidateQueries({ queryKey: ["tasks"] }),
		]);
	};

	const stage = useMutation({
		mutationFn: (input: { path: string; staged: boolean }) =>
			api(`/workspaces/${workspaceId}/git/index`, {
				...input,
				revision: changes.data?.indexRevision ?? "",
			}),
		onSuccess: async () => {
			await invalidate();
			void client.invalidateQueries({ queryKey: ["git-diff", workspaceId] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const commit = useMutation({
		mutationFn: (input: { message: string; revision: string }) => api(`/workspaces/${workspaceId}/git/commit`, input),
		onSuccess: async () => {
			setMessage("");
			toast.push("提交成功");
			await invalidate();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const discard = useMutation({
		mutationFn: (input: { path: string; staged: boolean }) => api(`/workspaces/${workspaceId}/git/discard`, input),
		onSuccess: async () => {
			setDiscardTarget(undefined);
			toast.push("已丢弃改动");
			await invalidate();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const branch = useMutation({
		mutationFn: (input: { action: "create" | "switch" | "delete"; name: string }) =>
			api(`/workspaces/${workspaceId}/git/branches`, {
				...input,
				revision: changes.data?.indexRevision ?? "",
				...(input.action === "create" && changes.data?.branch ? { base: changes.data.branch } : {}),
			}),
		onSuccess: async () => {
			setBranchOpen(undefined);
			setBranchName("");
			toast.push("分支已更新");
			await invalidate();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const [stagingAll, setStagingAll] = useState(false);
	const stageAll = async (files: GitChange[], stagedValue: boolean) => {
		if (!files.length || !changes.data) return;
		setStagingAll(true);
		try {
			let revision = changes.data.indexRevision;
			for (const file of files) {
				const next = await api<GitChanges>(`/workspaces/${workspaceId}/git/index`, {
					path: file.path,
					staged: stagedValue,
					revision,
				});
				revision = next.indexRevision;
			}
			await invalidate();
			void client.invalidateQueries({ queryKey: ["git-diff", workspaceId] });
		} catch (error) {
			toast.push(errorMessage(error), "error");
			await invalidate();
		} finally {
			setStagingAll(false);
		}
	};

	const stagedCount = staged.length;

	if (changes.isError) {
		return (
			<div className="view-surface git-view git-view--empty">
				<div className="git-empty">
					<GitBranch size={24} />
					<div className="git-empty__title">无法读取 Git 状态</div>
					<div className="git-empty__text">{errorMessage(changes.error)}</div>
					{workspace ? <div className="git-empty__path mono">{workspace.path}</div> : null}
					<Button variant="secondary" onClick={() => void changes.refetch()}>
						重试
					</Button>
				</div>
			</div>
		);
	}

	return (
		<div
			ref={rootRef}
			className={`view-surface git-view ${changesVisible ? "" : "is-left-collapsed"} ${
				commitVisible ? "" : "is-right-collapsed"
			}`}
			style={paneStyle}
		>
			<aside className="git-changes" aria-label="变更列表">
				<div className="git-changes__head">
					<div className="git-changes__title">
						<span>变更</span>
						<span className="git-changes__count">{total}</span>
					</div>
					<IconButton
						label="刷新"
						size="sm"
						onClick={() => {
							void changes.refetch();
							void log.refetch();
							void diff.refetch();
						}}
					>
						<RefreshCw size={12} />
					</IconButton>
				</div>
				<div className="git-branch-row">
					<GitBranch size={12} />
					<span className="git-branch-row__name">{changes.data?.branch ?? "—"}</span>
					<span className="git-branch-row__sha mono">{shortSha(changes.data?.head)}</span>
				</div>
				<div className="git-changes__list">
					<div className="git-group">
						<div className="git-group__head">
							<span>暂存区</span>
							<span className="git-group__count">{staged.length}</span>
							<button
								type="button"
								className="link git-group__action"
								disabled={staged.length === 0 || stagingAll}
								onClick={() => void stageAll(staged, false)}
							>
								全部取消
							</button>
						</div>
						{staged.length === 0 ? (
							<div className="git-group__empty">暂存区为空</div>
						) : (
							staged.map((file) => {
								const letter = statusLetter(file, true);
								const active = selected?.path === file.path && selected.staged;
								return (
									<button
										type="button"
										key={`staged-${file.path}`}
										className={`git-file ${active ? "git-file--active" : ""}`}
										onClick={() => setSelected({ path: file.path, staged: true })}
										onContextMenu={(event) => {
											event.preventDefault();
											setDiscardStaged(true);
											setDiscardTarget({ path: file.path, staged: true });
										}}
									>
										<span className={`git-status ${statusClass(letter)}`}>{letter}</span>
										<span className="git-file__path">{file.path}</span>
										<span className="git-file__stats">
											{file.added ? <span className="delta--add">+{file.added}</span> : null}
											{file.deleted ? <span className="delta--del">-{file.deleted}</span> : null}
										</span>
									</button>
								);
							})
						)}
					</div>
					<div className="git-group">
						<div className="git-group__head">
							<span>工作区</span>
							<span className="git-group__count">{working.length}</span>
							<button
								type="button"
								className="link git-group__action"
								disabled={working.length === 0 || stagingAll}
								onClick={() => void stageAll(working, true)}
							>
								全部暂存
							</button>
						</div>
						{working.length === 0 ? (
							<div className="git-group__empty">没有未暂存的改动</div>
						) : (
							working.map((file) => {
								const letter = statusLetter(file, false);
								const active = selected?.path === file.path && !selected.staged;
								return (
									<button
										type="button"
										key={`working-${file.path}`}
										className={`git-file ${active ? "git-file--active" : ""}`}
										onClick={() =>
											setSelected({ path: file.path, staged: false, untracked: file.index === "?" })
										}
										onContextMenu={(event) => {
											event.preventDefault();
											setDiscardStaged(false);
											setDiscardTarget({ path: file.path, staged: false });
										}}
									>
										<span className={`git-status ${statusClass(letter)}`}>{letter}</span>
										<span className="git-file__path">{file.path}</span>
										<span className="git-file__stats">
											{file.added ? <span className="delta--add">+{file.added}</span> : null}
											{file.deleted ? <span className="delta--del">-{file.deleted}</span> : null}
										</span>
									</button>
								);
							})
						)}
					</div>
					{untracked.length ? <div className="git-hint">右键文件可丢弃改动</div> : null}
				</div>
			</aside>

			<section className="git-diff">
				{selected ? (
					<>
						<div className="git-diff__toolbar">
							<div className="git-diff__file">
								<span>{selected.path}</span>
								<span className={`pill ${selected.staged ? "pill--running" : "pill--idle"}`}>
									{selected.staged ? "已暂存" : "未暂存"}
								</span>
							</div>
							<div className="git-diff__actions">
								<IconButton
									label={changesVisible ? "收起变更栏" : "展开变更栏"}
									size="sm"
									onClick={() => setChangesOpen(!changesOpen)}
								>
									{changesVisible ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
								</IconButton>
								<IconButton
									label={commitVisible ? "收起提交面板" : "展开提交面板"}
									size="sm"
									onClick={() => setCommitOpen(!commitOpen)}
								>
									{commitVisible ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
								</IconButton>
								<button
									type="button"
									className="btn btn--dark btn--sm"
									disabled={stage.isPending}
									onClick={() => stage.mutate({ path: selected.path, staged: !selected.staged })}
								>
									{selected.staged ? "取消暂存" : "暂存整文件"}
								</button>
								<button
									type="button"
									className="link link--danger"
									onClick={() => {
										setDiscardStaged(selected.staged);
										setDiscardTarget(selected);
									}}
								>
									丢弃
								</button>
							</div>
						</div>
						<div className="git-diff__body">
							{diff.isLoading ? (
								<div className="diff-empty">
									<Spinner /> 正在读取差异…
								</div>
							) : diff.isError ? (
								<div className="diff-empty">{errorMessage(diff.error)}</div>
							) : (
								<DiffView
									text={diff.data?.text ?? ""}
									language={languageForPath(selected.path)}
									emptyLabel="没有可显示的差异"
									showCount
								/>
							)}
						</div>
					</>
				) : (
					<div className="git-diff__empty">
						<GitCommitHorizontal size={24} />
						<div>选择左侧文件查看差异</div>
						<div className="git-diff__empty-hint">暂存后可填写提交信息并提交。</div>
						<div className="git-diff__empty-actions">
							<Button variant="secondary" size="sm" onClick={() => setChangesOpen(!changesOpen)}>
								{changesVisible ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
								{changesVisible ? "收起变更栏" : "展开变更栏"}
							</Button>
							<Button variant="secondary" size="sm" onClick={() => setCommitOpen(!commitOpen)}>
								{commitVisible ? <PanelRightClose size={12} /> : <PanelRightOpen size={12} />}
								{commitVisible ? "收起提交面板" : "展开提交面板"}
							</Button>
						</div>
					</div>
				)}
			</section>

			<aside className="git-commit" aria-label="提交">
				<div className="git-commit__head">
					<span>提交</span>
					<span className="mono">index {shortSha(changes.data?.indexRevision)}</span>
				</div>
				<div className="git-commit__compose">
					<textarea
						className="git-commit__input"
						placeholder={"修复鉴权分支：按角色隔离判断\n\n保持 super_admin 兼容路径，补充拒绝路径用例"}
						value={message}
						onChange={(event) => setMessage(event.target.value.slice(0, 4000))}
						onKeyDown={(event) => {
							if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && message.trim() && stagedCount) {
								event.preventDefault();
								commit.mutate({ message: message.trim(), revision: changes.data?.indexRevision ?? "" });
							}
						}}
					/>
					<div className="git-commit__hint">
						<span>1–4000 字符</span>
						<span>Cmd + Enter</span>
					</div>
					<Button
						variant="primary"
						block
						disabled={!message.trim() || stagedCount === 0 || commit.isPending}
						onClick={() =>
							commit.mutate({ message: message.trim(), revision: changes.data?.indexRevision ?? "" })
						}
					>
						{commit.isPending
							? "正在提交…"
							: `提交 ${stagedCount} 个文件到 ${changes.data?.branch ?? "当前分支"}`}
					</Button>
				</div>
				<div className="git-commit__history-head">
					<span>最近提交</span>
					<button type="button" className="link" onClick={() => setHistoryOpen(true)}>
						全部历史 →
					</button>
				</div>
				<div className="git-commit__history">
					{log.isLoading ? (
						<div className="git-commit__loading">
							<Spinner /> 读取历史…
						</div>
					) : log.isError ? (
						<div className="git-commit__loading">{errorMessage(log.error)}</div>
					) : (log.data?.commits ?? []).length === 0 ? (
						<div className="git-commit__loading">还没有提交</div>
					) : (
						(log.data?.commits ?? []).map((entry) => (
							<button
								type="button"
								key={entry.sha}
								className="git-history-row"
								onClick={() => setDetailSha(entry.sha)}
							>
								<span className="git-history-row__sha mono">{shortSha(entry.sha)}</span>
								<span className="git-history-row__subject">{entry.subject}</span>
								<span className="git-history-row__time">{formatRelative(entry.authorTime)}</span>
							</button>
						))
					)}
				</div>
				<div className="git-commit__branches">
					<Button variant="secondary" size="sm" onClick={() => setBranchOpen("switch")}>
						切换分支
					</Button>
					<Button variant="secondary" size="sm" onClick={() => setBranchOpen("create")}>
						新建分支
					</Button>
				</div>
			</aside>

			<Modal
				open={Boolean(discardTarget)}
				onClose={() => setDiscardTarget(undefined)}
				title="丢弃改动？"
				width={520}
				footer={
					<>
						<Button variant="secondary" onClick={() => setDiscardTarget(undefined)}>
							取消
						</Button>
						<Button
							variant="danger-solid"
							disabled={discard.isPending}
							onClick={() => {
								if (discardTarget) discard.mutate({ path: discardTarget.path, staged: discardStaged });
							}}
						>
							丢弃改动
						</Button>
					</>
				}
			>
				<div className="discard-dialog">
					丢弃后无法恢复，已暂存的 <span className="mono">{discardTarget?.path}</span> 改动会一并清空。
				</div>
			</Modal>

			<Modal
				open={historyOpen}
				onClose={() => setHistoryOpen(false)}
				title="提交历史"
				subtitle={`${changes.data?.branch ?? ""} · ${history.data?.commits.length ?? 0} 个提交`}
				width={640}
				footer={
					<Button variant="secondary" onClick={() => setHistoryOpen(false)}>
						关闭
					</Button>
				}
			>
				<div className="history-list">
					{history.isLoading ? (
						<div className="git-commit__loading">
							<Spinner /> 读取历史…
						</div>
					) : (
						(history.data?.commits ?? []).map((entry) => (
							<button
								type="button"
								key={entry.sha}
								className="history-row"
								onClick={() => {
									setDetailSha(entry.sha);
									setHistoryOpen(false);
								}}
							>
								<span className="mono history-row__sha">{shortSha(entry.sha)}</span>
								<span className="history-row__subject">{entry.subject}</span>
								<span className="history-row__meta">
									{entry.author} · {formatRelative(entry.authorTime)}
								</span>
							</button>
						))
					)}
				</div>
			</Modal>

			<Modal
				open={Boolean(detailSha)}
				onClose={() => setDetailSha(undefined)}
				title={detail.data?.subject ?? "提交详情"}
				subtitle={
					detail.data
						? `${shortSha(detail.data.sha)} · ${detail.data.author} · ${formatRelative(detail.data.authorTime)}`
						: ""
				}
				width={720}
				footer={
					<Button variant="secondary" onClick={() => setDetailSha(undefined)}>
						关闭
					</Button>
				}
			>
				{detail.isLoading ? (
					<div className="git-commit__loading">
						<Spinner /> 读取提交…
					</div>
				) : detail.isError ? (
					<div className="form-error">{errorMessage(detail.error)}</div>
				) : detail.data ? (
					<div className="commit-detail">
						{detail.data.body ? <pre className="commit-detail__body">{detail.data.body}</pre> : null}
						{detail.data.files.map((file) => (
							<details key={file.path} className="commit-file" open={detail.data.files.length === 1}>
								<summary>
									<span className={`git-status ${statusClass(file.status)}`}>{file.status}</span>
									<span className="mono">{file.path}</span>
								</summary>
								<div className="commit-file__diff">
									<DiffView text={file.diff} language={languageForPath(file.path)} />
								</div>
							</details>
						))}
					</div>
				) : null}
			</Modal>

			<Modal
				open={Boolean(branchOpen)}
				onClose={() => setBranchOpen(undefined)}
				title={branchOpen === "create" ? "新建分支" : "切换分支"}
				subtitle={
					branchOpen === "create"
						? `基于 ${changes.data?.branch ?? "当前分支"} 创建新分支。`
						: "工作区有改动时无法切换，请先提交或用终端处理。"
				}
				footer={
					<>
						<Button variant="secondary" onClick={() => setBranchOpen(undefined)}>
							取消
						</Button>
						<Button
							variant="primary"
							disabled={!branchName.trim() || branch.isPending}
							onClick={() => {
								if (!branchOpen) return;
								branch.mutate({ action: branchOpen, name: branchName.trim() });
							}}
						>
							{branchOpen === "create" ? "创建分支" : "切换"}
						</Button>
					</>
				}
			>
				{branchOpen === "switch" ? (
					<div className="branch-list">
						{(changes.data?.branches ?? []).map((name) => (
							<button
								type="button"
								key={name}
								className={`branch-row ${name === changes.data?.branch ? "branch-row--active" : ""}`}
								onClick={() => setBranchName(name)}
							>
								<GitBranch size={12} />
								<span>{name}</span>
								{name === changes.data?.branch ? <Check size={12} className="branch-row__check" /> : null}
							</button>
						))}
					</div>
				) : (
					<input
						className="field"
						value={branchName}
						onChange={(event) => setBranchName(event.target.value)}
						placeholder="feature/your-branch"
						spellCheck={false}
					/>
				)}
			</Modal>
			{changesVisible ? (
				<PaneResizer
					side="left"
					width={leftWidth}
					min={minLeft}
					max={maxLeftLimit}
					onResize={setLeftPref}
					onReset={() => setLeftPref(210)}
					label="调整变更栏宽度"
				/>
			) : null}
			{commitVisible ? (
				<PaneResizer
					side="right"
					width={rightWidth}
					min={minRight}
					max={maxRightLimit}
					onResize={setRightPref}
					onReset={() => setRightPref(220)}
					label="调整提交面板宽度"
				/>
			) : null}
		</div>
	);
}
