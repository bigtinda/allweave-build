import { useQueryClient } from "@tanstack/react-query";
import { FolderClosed, FolderOpen, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../services/api.ts";
import { baseName } from "../services/format.ts";
import { useAppStore } from "../stores/app.ts";
import { Button, Field, Modal, TextInput } from "./ui.tsx";

interface AddFailure {
	path: string;
	message: string;
}

function cleanPath(value: string): string {
	const trimmed = value.trim();
	if (trimmed === "/" || /^[a-zA-Z]:[\\/]$/u.test(trimmed)) return trimmed;
	return trimmed.replace(/[\\/]+$/u, "");
}

function pathKey(value: string): string {
	return /^[a-zA-Z]:[\\/]/u.test(value) || value.startsWith("\\\\") ? value.toLowerCase() : value;
}

function friendlyAddError(message: string): string {
	if (message.includes("native folder picker")) return "当前系统不支持系统文件夹选择器，请手动输入路径";
	if (message.includes("ENOENT")) return "目录不存在";
	if (message.includes("EACCES") || message.includes("EPERM")) return "没有访问权限";
	if (message.includes("Workspace must be a directory")) return "路径不是文件夹";
	if (message.includes("插件开发工作区")) return "该目录由系统管理，不能添加";
	return message;
}

export function WorkspaceDialog({
	open,
	onClose,
	onAdded,
}: {
	open: boolean;
	onClose: () => void;
	onAdded: (id: string) => void;
}) {
	const client = useQueryClient();
	const [path, setPath] = useState("");
	const [name, setName] = useState("");
	const [staged, setStaged] = useState<string[]>([]);
	const [error, setError] = useState("");
	const [picking, setPicking] = useState(false);
	const [pending, setPending] = useState(false);
	const [progress, setProgress] = useState({ done: 0, total: 0 });
	const setWorkspaceId = useAppStore((state) => state.setWorkspaceId);
	const busy = picking || pending;
	const typedPath = cleanPath(path);
	const stagedKeys = new Set(staged.map(pathKey));
	const allPaths = typedPath && !stagedKeys.has(pathKey(typedPath)) ? [...staged, typedPath] : staged;
	const count = allPaths.length;

	useEffect(() => {
		if (open) {
			setError("");
			setStaged([]);
			setProgress({ done: 0, total: 0 });
		}
	}, [open]);

	const addPath = (value: string) => {
		const next = cleanPath(value);
		if (!next) return;
		if (staged.some((entry) => pathKey(entry) === pathKey(next))) {
			setError("该目录已在待添加列表中");
			return;
		}
		setError("");
		setStaged((entries) => [...entries, next]);
	};

	const pickFolder = async () => {
		setError("");
		setPicking(true);
		try {
			const result = await api<{ path: string | null }>("/local-folders/pick", {}, "POST");
			if (result.path) addPath(result.path);
		} catch (failure) {
			setError(friendlyAddError(errorMessage(failure)));
		} finally {
			setPicking(false);
		}
	};

	const submit = async () => {
		if (busy || count === 0) return;
		const paths = allPaths;
		setStaged(paths);
		setPath("");
		setPending(true);
		setError("");
		setProgress({ done: 0, total: paths.length });
		const added: Array<{ id: string }> = [];
		const failed: AddFailure[] = [];
		for (let index = 0; index < paths.length; index += 1) {
			const entry = paths[index];
			try {
				const workspace = await api<{ id: string }>("/workspaces", {
					path: entry,
					...(paths.length === 1 && name.trim() ? { name: name.trim() } : {}),
					authorize: true,
				});
				added.push(workspace);
			} catch (failure) {
				failed.push({ path: entry, message: friendlyAddError(errorMessage(failure)) });
			}
			setProgress({ done: index + 1, total: paths.length });
		}
		await client.invalidateQueries({ queryKey: ["workspaces"] });
		setPending(false);
		if (added.length > 0) {
			const last = added[added.length - 1];
			setWorkspaceId(last.id);
			onAdded(last.id);
		}
		if (failed.length === 0) {
			setStaged([]);
			setName("");
			setProgress({ done: 0, total: 0 });
			onClose();
			return;
		}
		setStaged(failed.map((entry) => entry.path));
		const details = failed.map((entry) => `${baseName(entry.path)}：${entry.message}`).join("；");
		setError(
			added.length > 0
				? `已添加 ${added.length} 个工作区，${failed.length} 个失败。${details}`
				: `添加失败。${details}`,
		);
	};

	return (
		<Modal
			open={open}
			onClose={busy ? () => undefined : onClose}
			title="添加本地工作区"
			subtitle="Build 只读取你显式授权的目录，凭证与文件都不会离开本机。"
			footer={
				<>
					<Button variant="secondary" onClick={onClose} disabled={busy}>
						取消
					</Button>
					<Button variant="primary" disabled={count === 0 || busy} onClick={() => void submit()}>
						{pending
							? `正在添加 ${progress.done}/${progress.total}…`
							: picking
								? "等待选择…"
								: count > 1
									? `添加 ${count} 个工作区`
									: "添加工作区"}
					</Button>
				</>
			}
		>
			<Field label="目录路径" hint="可直接输入路径并按 Enter 加入列表，或使用 Windows 文件管理器选择文件夹。">
				<div className="workspace-path-row">
					<TextInput
						value={path}
						onChange={(event) => setPath(event.target.value)}
						placeholder="输入本地目录的绝对路径"
						autoFocus
						spellCheck={false}
						disabled={busy}
						onKeyDown={(event) => {
							if (event.key === "Enter" && typedPath) {
								event.preventDefault();
								addPath(typedPath);
								setPath("");
							}
						}}
					/>
					<Button variant="secondary" disabled={busy} onClick={() => void pickFolder()}>
						<FolderOpen size={13} />
						{picking ? "等待选择…" : "浏览文件夹…"}
					</Button>
				</div>
			</Field>
			{count > 0 ? (
				<div className="workspace-picker">
					<div className="workspace-picker__head">
						<span>已选择 {count} 个文件夹</span>
						<button
							type="button"
							className="link"
							disabled={busy}
							onClick={() => {
								setStaged([]);
								setPath("");
								setError("");
							}}
						>
							清空
						</button>
					</div>
					<div className="workspace-picker__list">
						{allPaths.map((entry) => (
							<div className="workspace-picker__row" key={entry}>
								<FolderClosed size={14} />
								<span className="workspace-picker__body">
									<span className="workspace-picker__name">{baseName(entry)}</span>
									<span className="workspace-picker__path mono">{entry}</span>
								</span>
								<button
									type="button"
									className="icon-btn icon-btn--xs workspace-picker__remove"
									aria-label={`移除 ${baseName(entry)}`}
									disabled={busy}
									onClick={() => {
										if (entry === typedPath) setPath("");
										else setStaged((entries) => entries.filter((value) => value !== entry));
										setError("");
									}}
								>
									<X size={11} />
								</button>
							</div>
						))}
					</div>
					<div className="workspace-picker__note">可以继续点击“浏览文件夹…”添加更多目录。</div>
				</div>
			) : (
				<div className="workspace-hint">
					<FolderClosed size={14} />
					<span>可重复选择多个文件夹，添加时会逐一授权。</span>
				</div>
			)}
			<Field label="显示名称" hint={count > 1 ? "多个工作区将使用各自目录名作为名称。" : "可留空，默认使用目录名。"}>
				<TextInput
					value={name}
					onChange={(event) => setName(event.target.value)}
					placeholder="工作区名称"
					spellCheck={false}
					disabled={busy || count > 1}
				/>
			</Field>
			{error ? <div className="form-error">{error}</div> : null}
		</Modal>
	);
}
