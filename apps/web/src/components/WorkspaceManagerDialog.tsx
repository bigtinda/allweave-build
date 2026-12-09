import type { Workspace } from "@allweave/protocol";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FolderInput, FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../services/api.ts";
import { Button, Modal, TextInput, useToast } from "./ui.tsx";

export function WorkspaceManagerDialog({
	open,
	workspaces,
	currentWorkspaceId,
	onClose,
	onChanged,
}: {
	open: boolean;
	workspaces: Workspace[];
	currentWorkspaceId?: string;
	onClose: () => void;
	onChanged: () => void;
}) {
	const client = useQueryClient();
	const toast = useToast();
	const [relocating, setRelocating] = useState("");
	const [path, setPath] = useState("");
	const [deleting, setDeleting] = useState("");
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!open) {
			setRelocating("");
			setPath("");
			setDeleting("");
			setBusy(false);
		}
	}, [open]);

	const startRelocate = (workspace: Workspace) => {
		setDeleting("");
		setRelocating(workspace.id);
		setPath(workspace.path);
	};

	const pickFolder = async () => {
		setBusy(true);
		try {
			const result = await api<{ path: string | null }>("/local-folders/pick", {}, "POST");
			if (result.path) setPath(result.path);
		} catch (error) {
			toast.push(errorMessage(error), "error");
		} finally {
			setBusy(false);
		}
	};

	const saveRelocate = async () => {
		const value = path.trim();
		if (!relocating || !value) return;
		setBusy(true);
		try {
			await api<Workspace>(`/workspaces/${relocating}`, { path: value }, "PATCH");
			await client.invalidateQueries({ queryKey: ["workspaces"] });
			await client.invalidateQueries({ queryKey: ["sessions"] });
			void client.invalidateQueries({ queryKey: ["tree"] });
			void client.invalidateQueries({ queryKey: ["file"] });
			void client.invalidateQueries({ queryKey: ["git"] });
			toast.push("工作区位置已更新");
			setRelocating("");
			setPath("");
			onChanged();
		} catch (error) {
			toast.push(errorMessage(error), "error");
		} finally {
			setBusy(false);
		}
	};

	const removeWorkspace = async (workspace: Workspace) => {
		setBusy(true);
		try {
			await api(`/workspaces/${workspace.id}`, {}, "DELETE");
			await client.invalidateQueries({ queryKey: ["workspaces"] });
			await client.invalidateQueries({ queryKey: ["sessions"] });
			void client.invalidateQueries({ queryKey: ["storage"] });
			toast.push(`已删除工作区「${workspace.name}」`);
			setDeleting("");
			onChanged();
		} catch (error) {
			toast.push(errorMessage(error), "error");
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open={open}
			onClose={busy ? () => undefined : onClose}
			title="管理工作区"
			subtitle="更改位置会保留该工作区的会话；删除工作区会同时删除它的会话，但不会删除磁盘文件。"
			width={660}
			footer={
				<Button variant="secondary" onClick={onClose} disabled={busy}>
					关闭
				</Button>
			}
		>
			<div className="workspace-manager">
				{workspaces.map((workspace) => (
					<div className="workspace-manager__item" key={workspace.id}>
						<div className="workspace-manager__row">
							<div className="workspace-manager__body">
								<div className="workspace-manager__name">
									{workspace.name}
									{workspace.id === currentWorkspaceId ? (
										<span className="workspace-manager__current">当前</span>
									) : null}
								</div>
								<div className="workspace-manager__path mono">{workspace.path}</div>
							</div>
							<div className="workspace-manager__actions">
								<Button variant="secondary" size="sm" disabled={busy} onClick={() => startRelocate(workspace)}>
									<FolderInput size={12} />
									更改位置
								</Button>
								<Button
									variant="quiet"
									size="sm"
									disabled={busy}
									onClick={() => {
										setRelocating("");
										setDeleting(workspace.id);
									}}
								>
									<Trash2 size={12} />
									删除
								</Button>
							</div>
						</div>
						{relocating === workspace.id ? (
							<div className="workspace-manager__editor">
								<div className="workspace-manager__path-row">
									<TextInput
										value={path}
										onChange={(event) => setPath(event.target.value)}
										placeholder="新的本地目录绝对路径"
										spellCheck={false}
										disabled={busy}
										onKeyDown={(event) => {
											if (event.key === "Enter") void saveRelocate();
										}}
									/>
									<Button variant="secondary" disabled={busy} onClick={() => void pickFolder()}>
										<FolderOpen size={12} />
										浏览
									</Button>
								</div>
								<div className="workspace-manager__editor-actions">
									<Button
										variant="quiet"
										size="sm"
										disabled={busy}
										onClick={() => {
											setRelocating("");
											setPath("");
										}}
									>
										取消
									</Button>
									<Button
										variant="primary"
										size="sm"
										disabled={busy || !path.trim() || path.trim() === workspace.path}
										onClick={() => void saveRelocate()}
									>
										保存位置
									</Button>
								</div>
							</div>
						) : null}
						{deleting === workspace.id ? (
							<div className="workspace-manager__danger">
								<AlertTriangle size={14} />
								<span>
									确认删除工作区「{workspace.name}」？该工作区的全部会话将一并删除，磁盘文件不会被删除。
								</span>
								<div className="workspace-manager__danger-actions">
									<Button variant="quiet" size="sm" disabled={busy} onClick={() => setDeleting("")}>
										取消
									</Button>
									<Button
										variant="danger"
										size="sm"
										disabled={busy}
										onClick={() => void removeWorkspace(workspace)}
									>
										确认删除
									</Button>
								</div>
							</div>
						) : null}
					</div>
				))}
				{workspaces.length === 0 ? <div className="workspace-manager__empty">还没有工作区。</div> : null}
			</div>
		</Modal>
	);
}
