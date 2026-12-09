import Editor, { type OnMount } from "@monaco-editor/react";
import { useQueryClient } from "@tanstack/react-query";
import { FileCode2, GitBranch, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DiffView, parseUnifiedDiff } from "../../components/DiffView.tsx";
import { Button, Modal, useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { baseName, languageForPath, shortSha } from "../../services/format.ts";
import { useAppStore } from "../../stores/app.ts";
import { type EditorTab, tabLanguage, useEditorStore } from "../../stores/editor.ts";
import { BUILD_LIGHT, defineBuildTheme } from "../../theme/monaco.ts";

function lineCount(text: string): number {
	if (!text) return 0;
	return text.split("\n").length;
}

function tabDelta(tab: EditorTab): { added: number; deleted: number } {
	const parsed = parseUnifiedDiff(tab.diff ?? "");
	return { added: parsed.additions, deleted: parsed.deletions };
}

export function EditorPane({ workspaceId }: { workspaceId: string }) {
	const client = useQueryClient();
	const toast = useToast();
	const tabs = useEditorStore((state) => state.tabs);
	const activePath = useEditorStore((state) => state.activePath);
	const loadingPath = useEditorStore((state) => state.loadingPath);
	const error = useEditorStore((state) => state.error);
	const activate = useEditorStore((state) => state.activate);
	const update = useEditorStore((state) => state.update);
	const close = useEditorStore((state) => state.close);
	const setSaved = useEditorStore((state) => state.setSaved);
	const openTool = useAppStore((state) => state.openTool);
	const tab = tabs.find((entry) => entry.path === activePath);
	const [cursor, setCursor] = useState({ line: 1, column: 1 });
	const [saving, setSaving] = useState(false);
	const [discardTab, setDiscardTab] = useState<EditorTab | undefined>(undefined);
	const saveRef = useRef<() => void>(() => undefined);

	const save = useCallback(async () => {
		const current = useEditorStore
			.getState()
			.tabs.find((entry) => entry.path === useEditorStore.getState().activePath);
		if (!current || current.kind !== "file" || current.readOnly || !current.dirty) return;
		setSaving(true);
		try {
			const saved = await api<{ path: string; revision: string }>(
				`/workspaces/${workspaceId}/file`,
				{ path: current.path, content: current.content, revision: current.revision },
				"PUT",
			);
			setSaved(current.path, current.content, saved.revision);
			toast.push(`已保存 ${baseName(current.path)}`);
			void client.invalidateQueries({ queryKey: ["git", workspaceId] });
			void client.invalidateQueries({ queryKey: ["tree", workspaceId] });
		} catch (error) {
			toast.push(errorMessage(error), "error");
		} finally {
			setSaving(false);
		}
	}, [client, setSaved, toast, workspaceId]);
	saveRef.current = () => void save();

	const handleMount: OnMount = (editor, monaco) => {
		defineBuildTheme(monaco);
		editor.onDidChangeCursorPosition((event) => {
			setCursor({ line: event.position.lineNumber, column: event.position.column });
		});
		editor.updateOptions({ theme: BUILD_LIGHT });
	};

	useEffect(() => {
		setCursor({ line: 1, column: 1 });
	}, []);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
				event.preventDefault();
				saveRef.current();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return (
		<section className="editor-pane" aria-label="代码编辑器">
			<div className="editor-tabs" role="tablist">
				{tabs.length === 0 ? <span className="editor-tabs__placeholder">编辑器</span> : null}
				{tabs.map((entry) => {
					const isActive = entry.path === activePath;
					const delta = entry.kind === "diff" ? tabDelta(entry) : undefined;
					return (
						<div
							key={entry.path}
							className={`editor-tab ${isActive ? "editor-tab--active" : ""} ${
								entry.kind === "diff" ? "editor-tab--diff" : ""
							}`}
							role="tab"
							aria-selected={isActive}
							tabIndex={0}
							onClick={() => {
								activate(entry.path);
								useEditorStore.getState().setError("");
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === " ") activate(entry.path);
							}}
						>
							<span className="editor-tab__name">{entry.kind === "diff" ? "修订" : entry.name}</span>
							{delta ? (
								<span className="editor-tab__delta">
									<span className="delta--add">+{delta.added}</span>
									<span className="delta--del">-{delta.deleted}</span>
								</span>
							) : null}
							{entry.dirty ? <span className="editor-tab__dirty" title="未保存" /> : null}
							<button
								type="button"
								className="editor-tab__close"
								aria-label={`关闭 ${entry.name}`}
								onClick={(event) => {
									event.stopPropagation();
									if (entry.dirty && entry.kind === "file") {
										setDiscardTab(entry);
										return;
									}
									close(entry.path);
								}}
							>
								<X size={11} />
							</button>
						</div>
					);
				})}
			</div>
			{tab ? (
				<>
					<div className="editor-pathbar">
						<div className="editor-pathbar__crumbs">
							{tab.kind === "diff" ? (
								<>
									<span className="editor-pathbar__diff">
										<GitBranch size={11} />
										修订
									</span>
									<span className="editor-pathbar__sep">/</span>
									<span>{tab.path.replace(/::diff$/u, "")}</span>
									<span className="editor-pathbar__badge">{tab.diffStaged ? "已暂存" : "未暂存"}</span>
								</>
							) : (
								tab.path.split("/").map((part, index, parts) => (
									<span key={parts.slice(0, index + 1).join("/")} className="editor-pathbar__part">
										<span className={index === parts.length - 1 ? "editor-pathbar__file" : ""}>{part}</span>
										{index < parts.length - 1 ? <span className="editor-pathbar__sep">/</span> : null}
									</span>
								))
							)}
						</div>
						<div className="editor-pathbar__info">
							{tab.kind === "diff" ? (
								<>
									<span>{tab.diffStaged ? "index" : "working tree"}</span>
									<span className="dot-sep">·</span>
									<span>只读</span>
								</>
							) : (
								<>
									<span>{lineCount(tab.content)} 行</span>
									<span className="dot-sep">·</span>
									<span>UTF-8</span>
									{tab.revision ? (
										<>
											<span className="dot-sep">·</span>
											<span className="mono">revision {shortSha(tab.revision)}</span>
										</>
									) : null}
								</>
							)}
						</div>
					</div>
					<div className="editor-body">
						{tab.kind === "diff" ? (
							<DiffView text={tab.diff ?? ""} language={languageForPath(tab.path.replace(/::diff$/u, ""))} />
						) : (
							<Editor
								path={`file:///${workspaceId}/${tab.path}`}
								language={tabLanguage(tab)}
								value={tab.content}
								theme={BUILD_LIGHT}
								beforeMount={defineBuildTheme}
								onMount={handleMount}
								onChange={(value) => update(tab.path, value ?? "")}
								options={{
									readOnly: tab.readOnly,
									fontSize: 12,
									lineHeight: 24,
									fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
									fontLigatures: false,
									minimap: { enabled: false },
									folding: false,
									glyphMargin: false,
									lineDecorationsWidth: 10,
									lineNumbersMinChars: 3,
									renderLineHighlight: "line",
									overviewRulerBorder: false,
									hideCursorInOverviewRuler: true,
									scrollBeyondLastLine: false,
									scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
									padding: { top: 12, bottom: 12 },
									tabSize: 2,
									detectIndentation: false,
									automaticLayout: true,
									wordWrap: "off",
									contextmenu: false,
									stickyScroll: { enabled: false },
									guides: { indentation: false, bracketPairs: false },
								}}
							/>
						)}
						{loadingPath ? (
							<div className="editor-loading">
								<span className="spinner" /> 正在打开 {baseName(loadingPath)}
							</div>
						) : null}
						{error ? (
							<div className="editor-error">
								<div>无法打开文件</div>
								<div className="editor-error__detail">{error}</div>
							</div>
						) : null}
					</div>
					<div className="editor-statusbar">
						<div className="editor-statusbar__left">
							<FileCode2 size={12} />
							<span>{baseName(tab.path)}</span>
							<span className={`editor-statusbar__state ${tab.dirty ? "is-dirty" : ""}`}>
								{tab.kind === "diff" ? "只读" : tab.dirty ? "已修改" : "已保存"}
							</span>
							{saving ? <span className="editor-statusbar__saving">保存中…</span> : null}
							{tab.kind === "file" && !tab.dirty ? null : null}
						</div>
						<div className="editor-statusbar__right">
							<span>分支隔离模式</span>
							<span className="dot-sep">·</span>
							<span>
								Ln {cursor.line}, Col {cursor.column}
							</span>
							<span className="dot-sep">·</span>
							<span>Spaces: 2</span>
						</div>
					</div>
				</>
			) : (
				<>
					<div className="editor-pathbar editor-pathbar--empty">
						<span>未打开文件</span>
					</div>
					<div className="editor-empty">
						<div className="editor-empty__icon">
							<FileCode2 size={22} />
						</div>
						<div className="editor-empty__title">{error ? "无法打开文件" : "在右侧打开文件"}</div>
						<div className="editor-empty__hint">
							{error || "从工具卡、消息中的文件或文件浏览里选择文件。支持直接修改并保存。"}
						</div>
						<Button variant="secondary" size="sm" onClick={() => openTool("files")}>
							浏览文件
						</Button>
					</div>
				</>
			)}
			<Modal
				open={Boolean(discardTab)}
				onClose={() => setDiscardTab(undefined)}
				title="丢弃未保存的修改？"
				footer={
					<>
						<Button variant="secondary" onClick={() => setDiscardTab(undefined)}>
							取消
						</Button>
						<Button
							variant="danger-solid"
							onClick={() => {
								if (discardTab) close(discardTab.path);
								setDiscardTab(undefined);
							}}
						>
							丢弃修改
						</Button>
					</>
				}
			>
				<div className="discard-dialog">
					关闭后 <span className="mono">{discardTab?.name}</span> 的未保存修改会一并丢失，此操作不可恢复。
				</div>
			</Modal>
		</section>
	);
}
