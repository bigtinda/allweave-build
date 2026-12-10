import type { SessionDetail, SessionSummary, StorageSummary, UsageSummary, Workspace } from "@allweave/protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { BuildMark } from "./components/BuildMark.tsx";
import { GlobalSearch } from "./components/GlobalSearch.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { Button, ToastProvider, useToast } from "./components/ui.tsx";
import { WorkspaceDialog } from "./components/WorkspaceDialog.tsx";
import { WorkspaceManagerDialog } from "./components/WorkspaceManagerDialog.tsx";
import { SessionsView } from "./features/sessions/SessionsView.tsx";
import { SettingsView } from "./features/settings/SettingsView.tsx";
import { api, errorMessage } from "./services/api.ts";
import { previewKind } from "./services/file-preview.ts";
import { useAppStore } from "./stores/app.ts";
import { useEditorStore } from "./stores/editor.ts";

function ServiceUnavailable({ onRetry, message }: { onRetry: () => void; message: string }) {
	return (
		<div className="onboarding">
			<div className="onboarding__card">
				<div className="onboarding__mark">
					<BuildMark size={28} />
				</div>
				<div className="onboarding__title">本地服务未连接</div>
				<div className="onboarding__text">无法连接 Build 本地服务：{message}</div>
				<div className="onboarding__actions">
					<Button variant="primary" onClick={onRetry}>
						重新连接
					</Button>
				</div>
			</div>
		</div>
	);
}

function Onboarding({ onAdd }: { onAdd: () => void }) {
	return (
		<div className="onboarding">
			<div className="onboarding__card">
				<div className="onboarding__mark">
					<BuildMark size={28} />
				</div>
				<div className="onboarding__title">添加一个本地工作区</div>
				<div className="onboarding__text">
					Build 只读取你显式授权的目录。会话、审批与命令都在本机执行，文件不会上传到远端。
				</div>
				<div className="onboarding__actions">
					<Button variant="primary" onClick={onAdd}>
						<FolderPlus size={13} />
						添加工作区
					</Button>
				</div>
				<div className="onboarding__foot">支持任意本地目录 · Windows / macOS / Linux</div>
			</div>
		</div>
	);
}

function AppShell() {
	const client = useQueryClient();
	const toast = useToast();
	const view = useAppStore((state) => state.view);
	const setView = useAppStore((state) => state.setView);
	const workspaceId = useAppStore((state) => state.workspaceId);
	const setWorkspaceId = useAppStore((state) => state.setWorkspaceId);
	const sessionId = useAppStore((state) => state.sessionId);
	const setSessionId = useAppStore((state) => state.setSessionId);
	const preferences = useAppStore((state) => state.preferences);
	const setSettingsSection = useAppStore((state) => state.setSettingsSection);
	const panels = useAppStore((state) => state.panels);
	const setPanel = useAppStore((state) => state.setPanel);
	const openTool = useAppStore((state) => state.openTool);
	const [searchOpen, setSearchOpen] = useState(false);
	const [workspaceDialog, setWorkspaceDialog] = useState(false);
	const [workspaceManager, setWorkspaceManager] = useState(false);
	const [filesRequest, setFilesRequest] = useState<{ path: string; id: number }>();
	const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

	useEffect(() => {
		const onResize = () => setViewportWidth(window.innerWidth);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const autoLeft = view === "settings" || viewportWidth >= 801;

	const workspacesQuery = useQuery({
		queryKey: ["workspaces"],
		queryFn: () => api<Workspace[]>("/workspaces"),
	});
	const userWorkspaces = (workspacesQuery.data ?? []).filter((workspace) => workspace.kind !== "plugin-development");
	const workspace = userWorkspaces.find((entry) => entry.id === workspaceId) ?? userWorkspaces[0];

	useEffect(() => {
		if (workspace && workspace.id !== workspaceId) setWorkspaceId(workspace.id);
	}, [workspace, workspaceId, setWorkspaceId]);

	const sessionsQuery = useQuery({
		queryKey: ["sessions"],
		queryFn: () => api<SessionSummary[]>("/sessions"),
	});
	const scopedSessions = (sessionsQuery.data ?? []).filter(
		(session) => session.workspaceId === workspace?.id && session.purpose !== "plugin-development",
	);
	const activeSessions = scopedSessions.filter((session) => !session.archivedAt);

	useEffect(() => {
		if (!workspace) return;
		if (activeSessions.some((session) => session.id === sessionId)) return;
		if (sessionId && scopedSessions.some((session) => session.id === sessionId)) return;
		setSessionId(activeSessions[0]?.id ?? "");
	}, [activeSessions, scopedSessions, sessionId, setSessionId, workspace]);

	const storageQuery = useQuery({
		queryKey: ["storage"],
		queryFn: () => api<StorageSummary>("/storage"),
	});
	const usageQuery = useQuery({
		queryKey: ["usage"],
		queryFn: () => api<UsageSummary>("/usage"),
	});
	// Startup check; the settings page shares this cache and can force a refresh.
	useQuery({
		queryKey: ["update"],
		queryFn: () => api("/update"),
		staleTime: 6 * 60 * 60_000,
		refetchInterval: 24 * 60 * 60_000,
		retry: false,
	});

	useEffect(() => {
		useEditorStore.getState().reset(workspace?.id ?? "");
	}, [workspace?.id]);

	const createSession = useMutation({
		mutationFn: async () => {
			if (!workspace) throw new Error("请先添加工作区");
			const detail = await api<SessionDetail>("/sessions", {
				workspaceId: workspace.id,
				title: "新会话",
			});
			if (preferences.defaultModel) {
				await api(
					`/sessions/${detail.id}/model`,
					{
						provider: preferences.defaultModel.provider,
						modelId: preferences.defaultModel.id,
						thinkingLevel: preferences.defaultThinkingLevel,
					},
					"PUT",
				).catch(() => undefined);
			}
			await api(`/sessions/${detail.id}/access-mode`, { accessMode: preferences.defaultAccessMode }, "PUT").catch(
				() => undefined,
			);
			return detail;
		},
		onSuccess: async (detail) => {
			client.setQueryData(["session", detail.id], detail);
			await client.invalidateQueries({ queryKey: ["sessions"] });
			setSessionId(detail.id);
			setView("sessions");
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const openSession = useCallback(
		(id: string) => {
			setSessionId(id);
			setView("sessions");
		},
		[setSessionId, setView],
	);

	const openFileInEditor = useCallback(
		async (path: string) => {
			if (!workspace) return;
			setView("sessions");
			setPanel("sessions", "right", true);
			if (previewKind(path) !== "code") {
				setFilesRequest({ path, id: Date.now() });
				openTool("files");
				return;
			}
			openTool("editor");
			await useEditorStore.getState().open(workspace.id, path);
		},
		[openTool, setPanel, setView, workspace],
	);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const modifier = event.metaKey || event.ctrlKey;
			if (!modifier) return;
			const key = event.key.toLowerCase();
			if (key === "k") {
				event.preventDefault();
				setSearchOpen(true);
				return;
			}
			if (key === ",") {
				event.preventDefault();
				setSettingsSection("models");
				setView("settings");
				return;
			}
			if (key === "n") {
				event.preventDefault();
				if (!createSession.isPending) createSession.mutate();
				return;
			}
			if (["1", "2", "3", "4", "5", "6"].includes(key)) {
				event.preventDefault();
				if (key === "1") {
					setView("sessions");
					return;
				}
				if (key === "5") {
					setView("settings");
					return;
				}
				const tool = (["files", "git", "terminal", "browser"] as const)[Number(key) - 2];
				setView("sessions");
				setPanel("sessions", "right", true);
				openTool(tool);
				return;
			}
			if (key === "p") {
				event.preventDefault();
				setView("sessions");
				setPanel("sessions", "right", true);
				openTool("files");
				return;
			}
			if (key === "`") {
				event.preventDefault();
				setView("sessions");
				setPanel("sessions", "right", true);
				openTool("terminal");
				return;
			}
			if (key === "t") {
				event.preventDefault();
				setView("sessions");
				setPanel("sessions", "right", true);
				openTool("browser");
				return;
			}
			if (key === "g" && event.shiftKey) {
				event.preventDefault();
				setView("sessions");
				setPanel("sessions", "right", true);
				openTool("git");
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [createSession, openTool, setPanel, setSettingsSection, setView]);

	const closeSettings = () => setView("sessions");

	if (workspacesQuery.isLoading) {
		return (
			<div className="onboarding">
				<div className="onboarding__card">
					<div className="onboarding__mark">
						<BuildMark size={28} />
					</div>
					<div className="loading-line" style={{ justifyContent: "center" }}>
						<span className="spinner" /> 正在连接本地工作台…
					</div>
				</div>
			</div>
		);
	}

	if (workspacesQuery.isError) {
		return (
			<ServiceUnavailable
				message={errorMessage(workspacesQuery.error)}
				onRetry={() => void workspacesQuery.refetch()}
			/>
		);
	}

	return (
		<div className="app-shell">
			<TopBar
				workspace={workspace}
				workspaces={userWorkspaces}
				usage={preferences.showUsageInTopBar ? usageQuery.data : undefined}
				onSearch={() => setSearchOpen(true)}
				onSelectWorkspace={(id) => {
					setWorkspaceId(id);
					setView("sessions");
				}}
				onAddWorkspace={() => setWorkspaceDialog(true)}
				onManageWorkspaces={() => setWorkspaceManager(true)}
			/>
			<main className="app-body">
				{!workspace ? (
					<Onboarding onAdd={() => setWorkspaceDialog(true)} />
				) : (
					<>
						<div className={`app-view ${view === "sessions" ? "" : "app-view--hidden"}`}>
							<SessionsView
								workspace={workspace}
								workspaceId={workspace.id}
								sessions={scopedSessions}
								sessionsLoading={sessionsQuery.isLoading}
								storage={storageQuery.data}
								selectedSessionId={sessionId}
								onSelectSession={setSessionId}
								onCreateSession={() => createSession.mutate()}
								onOpenFile={(path) => void openFileInEditor(path)}
								creating={createSession.isPending}
								leftOpen={panels.sessions.left && autoLeft}
								rightOpen={panels.sessions.right}
								viewportWidth={viewportWidth}
								openRequest={filesRequest}
								onOpenSettings={() => {
									setSettingsSection("skills");
									setView("settings");
								}}
							/>
						</div>
						{view === "settings" ? (
							<div className="app-view">
								<SettingsView
									workspaceId={workspace.id}
									sessionId={sessionId}
									sessions={scopedSessions}
									storage={storageQuery.data}
									usage={usageQuery.data}
									onClose={closeSettings}
									onRefreshStorage={() => void storageQuery.refetch()}
									leftOpen={panels.settings.left}
								/>
							</div>
						) : null}
					</>
				)}
			</main>
			<GlobalSearch
				open={searchOpen}
				onClose={() => setSearchOpen(false)}
				workspaceId={workspace?.id ?? ""}
				sessions={activeSessions}
				onOpenSession={openSession}
				onOpenFile={(path) => void openFileInEditor(path)}
				onOpenTool={(tool) => {
					setView("sessions");
					setPanel("sessions", "right", true);
					openTool(tool);
				}}
				onNewSession={() => createSession.mutate()}
			/>
			<WorkspaceDialog
				open={workspaceDialog}
				onClose={() => setWorkspaceDialog(false)}
				onAdded={(id) => {
					setWorkspaceId(id);
					setView("sessions");
				}}
			/>
			<WorkspaceManagerDialog
				open={workspaceManager}
				workspaces={userWorkspaces}
				currentWorkspaceId={workspace?.id}
				onClose={() => setWorkspaceManager(false)}
				onChanged={() => void workspacesQuery.refetch()}
			/>
		</div>
	);
}

export function App() {
	return (
		<ToastProvider>
			<AppShell />
		</ToastProvider>
	);
}
