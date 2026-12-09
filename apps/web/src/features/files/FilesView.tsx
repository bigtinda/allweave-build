import type { FileContent, FileEntry, Workspace } from "@allweave/protocol";
import Editor from "@monaco-editor/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ChevronDown,
	ChevronRight,
	FilePlus2,
	FileText,
	Folder,
	FolderOpen,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
	RefreshCw,
	Save,
	Search,
	X,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Markdown } from "../../components/Markdown.tsx";
import {
	clampPaneWidth,
	PaneResizer,
	useElementWidth,
	useStoredPaneOpen,
	useStoredPaneWidth,
} from "../../components/PaneResizer.tsx";
import { Button, Field, IconButton, Modal, Segmented, TextInput, useToast } from "../../components/ui.tsx";
import { useWorkspaceEvents } from "../../hooks/useWorkspaceEvents.ts";
import { api, errorMessage } from "../../services/api.ts";
import { type PreviewKind, previewFormatLabel, previewKind } from "../../services/file-preview.ts";
import { baseName, formatBytes, formatDateTime, languageForPath, shortSha } from "../../services/format.ts";
import { useAppStore } from "../../stores/app.ts";
import { BUILD_LIGHT, defineBuildTheme } from "../../theme/monaco.ts";

function ImagePreview({ workspaceId, path }: { workspaceId: string; path: string }) {
	const image = useQuery({
		queryKey: ["image-preview", workspaceId, path],
		queryFn: () =>
			api<{ base64: string; mime: string }>(`/workspaces/${workspaceId}/image?path=${encodeURIComponent(path)}`),
	});
	if (image.isLoading) {
		return (
			<div className="file-preview__message">
				<span className="spinner" /> 正在读取图片…
			</div>
		);
	}
	if (image.isError) {
		return <div className="file-preview__message file-preview__message--error">{errorMessage(image.error)}</div>;
	}
	if (!image.data) return null;
	return (
		<div className="file-preview__image">
			<img src={`data:${image.data.mime};base64,${image.data.base64}`} alt={baseName(path)} />
		</div>
	);
}

function DocumentPreview({ workspaceId, path }: { workspaceId: string; path: string }) {
	const document = useQuery({
		queryKey: ["document-preview", workspaceId, path],
		queryFn: () => api<{ base64: string }>(`/workspaces/${workspaceId}/document?path=${encodeURIComponent(path)}`),
		staleTime: Infinity,
	});
	const [url, setUrl] = useState("");
	const viewerUrl = url ? `${url}#zoom=${/\.(xls|xlsx)$/iu.test(path) ? "125" : "page-width"}` : "";

	useEffect(() => {
		if (!document.data?.base64) return;
		const binary = atob(document.data.base64);
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
		const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
		setUrl(blobUrl);
		return () => URL.revokeObjectURL(blobUrl);
	}, [document.data]);

	if (document.isLoading) {
		return (
			<div className="file-preview__message">
				<span className="spinner" /> 正在转换文档…
			</div>
		);
	}
	if (document.isError) {
		return <div className="file-preview__message file-preview__message--error">{errorMessage(document.error)}</div>;
	}
	return (
		<div className="file-preview__document">
			<div className="file-preview__document-bar">
				<span>{previewFormatLabel(path)} · 只读预览</span>
				{url ? (
					<a className="link" href={url} target="_blank" rel="noreferrer">
						在新窗口打开
					</a>
				) : (
					<span className="spinner" />
				)}
			</div>
			{viewerUrl ? (
				<iframe className="file-preview__frame" src={viewerUrl} title={`${baseName(path)} 预览`} />
			) : null}
		</div>
	);
}

interface PreviewTab {
	path: string;
	name: string;
	entry?: FileEntry;
}

interface PreviewContent {
	content: string;
	revision: string;
	truncated: boolean;
	offset: number;
	nextOffset: number;
	size?: number;
}

function editorOptions() {
	return {
		readOnly: false,
		fontSize: 12,
		lineHeight: 24,
		fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
		fontLigatures: false,
		minimap: { enabled: false },
		folding: false,
		glyphMargin: false,
		lineDecorationsWidth: 10,
		lineNumbersMinChars: 3,
		renderLineHighlight: "line" as const,
		overviewRulerBorder: false,
		hideCursorInOverviewRuler: true,
		scrollBeyondLastLine: false,
		scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
		padding: { top: 12, bottom: 12 },
		tabSize: 2,
		automaticLayout: true,
		wordWrap: "off" as const,
		contextmenu: false,
		stickyScroll: { enabled: false },
		guides: { indentation: false, bracketPairs: false },
	};
}

function TreeNode({
	workspaceId,
	entry,
	level,
	onOpenFile,
}: {
	workspaceId: string;
	entry: FileEntry;
	level: number;
	onOpenFile: (entry: FileEntry) => void;
}) {
	const [open, setOpen] = useState(false);
	const children = useQuery({
		queryKey: ["tree", workspaceId, entry.path],
		enabled: open && entry.directory,
		queryFn: () => api<FileEntry[]>(`/workspaces/${workspaceId}/files?path=${encodeURIComponent(entry.path)}`),
	});
	const Icon = entry.directory ? (open ? FolderOpen : Folder) : FileText;
	return (
		<div>
			<button
				type="button"
				className={`tree-row ${entry.directory ? "tree-row--dir" : ""}`}
				style={{ paddingLeft: 12 + level * 14 }}
				onClick={() => {
					if (entry.directory) setOpen((value) => !value);
					else onOpenFile(entry);
				}}
				title={entry.path}
			>
				{entry.directory ? (
					open ? (
						<ChevronDown size={11} className="tree-row__chevron" />
					) : (
						<ChevronRight size={11} className="tree-row__chevron" />
					)
				) : (
					<span className="tree-row__chevron" />
				)}
				<Icon size={13} className="tree-row__icon" />
				<span className="tree-row__name">{entry.name}</span>
			</button>
			{open && entry.directory ? (
				children.isLoading ? (
					<div className="tree-row tree-row--loading" style={{ paddingLeft: 28 + level * 14 }}>
						正在读取…
					</div>
				) : (
					(children.data ?? []).map((child) => (
						<TreeNode
							key={child.path}
							workspaceId={workspaceId}
							entry={child}
							level={level + 1}
							onOpenFile={onOpenFile}
						/>
					))
				)
			) : null}
		</div>
	);
}

function FilePreview({
	workspaceId,
	tab,
	tabs,
	content,
	loading,
	error,
	kind,
	dirty,
	saving,
	treeVisible,
	searchVisible,
	onToggleTree,
	onToggleSearch,
	onChange,
	onSave,
	onActivate,
	onClose,
	onPage,
}: {
	workspaceId: string;
	tab: PreviewTab;
	tabs: PreviewTab[];
	content: PreviewContent | undefined;
	loading: boolean;
	error: string;
	kind: PreviewKind;
	dirty: boolean;
	saving: boolean;
	treeVisible: boolean;
	searchVisible: boolean;
	onToggleTree: () => void;
	onToggleSearch: () => void;
	onChange: (value: string) => void;
	onSave: () => void;
	onActivate: (path: string) => void;
	onClose: (path: string) => void;
	onPage: () => void;
}) {
	const [markdownSource, setMarkdownSource] = useState(true);
	useEffect(() => setMarkdownSource(true), []);
	const textPreview = kind === "markdown" || kind === "code";
	return (
		<div className="file-preview">
			<div className="file-preview__tabs" role="tablist">
				{tabs.map((entry) => (
					<div
						key={entry.path}
						className={`file-preview__tab ${entry.path === tab.path ? "file-preview__tab--active" : ""}`}
						role="tab"
						aria-selected={entry.path === tab.path}
						tabIndex={0}
						onClick={() => onActivate(entry.path)}
						onKeyDown={(event) => {
							if (event.key === "Enter") onActivate(entry.path);
						}}
					>
						<FileText size={11} />
						<span>{entry.name}</span>
						{dirty && entry.path === tab.path ? <span className="file-preview__dirty" /> : null}
						<button
							type="button"
							aria-label={`关闭 ${entry.name}`}
							onClick={(event) => {
								event.stopPropagation();
								onClose(entry.path);
							}}
						>
							<X size={10} />
						</button>
					</div>
				))}
				<div className="file-preview__tabs-actions">
					{textPreview ? (
						<IconButton
							label={saving ? "正在保存" : "保存"}
							size="sm"
							disabled={!dirty || saving}
							onClick={onSave}
						>
							{saving ? <span className="spinner" /> : <Save size={13} />}
						</IconButton>
					) : null}
					{kind === "markdown" ? (
						<Segmented
							value={markdownSource ? "source" : "preview"}
							options={[
								{ value: "source", label: "编辑" },
								{ value: "preview", label: "预览" },
							]}
							onChange={(value) => setMarkdownSource(value === "source")}
							className="file-preview__mode"
						/>
					) : null}
					<IconButton
						label={treeVisible ? "收起文件树" : "展开文件树"}
						size="sm"
						active={!treeVisible}
						onClick={onToggleTree}
					>
						{treeVisible ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
					</IconButton>
					<IconButton
						label={searchVisible ? "收起文件搜索" : "展开文件搜索"}
						size="sm"
						active={!searchVisible}
						onClick={onToggleSearch}
					>
						{searchVisible ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
					</IconButton>
				</div>
			</div>
			<div className="file-preview__pathbar">
				<div className="file-preview__crumbs">
					{tab.path.split("/").map((part, index, parts) => (
						<span key={parts.slice(0, index + 1).join("/")}>
							<span className={index === parts.length - 1 ? "file-preview__crumb--file" : ""}>{part}</span>
							{index < parts.length - 1 ? <span className="editor-pathbar__sep"> / </span> : null}
						</span>
					))}
				</div>
				<div className="file-preview__info">
					<span>{previewFormatLabel(tab.path)}</span>
					{content?.size !== undefined || tab.entry?.size !== undefined ? (
						<>
							<span className="dot-sep">·</span>
							<span>{formatBytes(content?.size ?? tab.entry?.size)}</span>
						</>
					) : null}
					{content ? (
						<>
							<span className="dot-sep">·</span>
							<span>{content.truncated ? "只读（文件过大）" : dirty ? "未保存" : "UTF-8"}</span>
							<span className="dot-sep">·</span>
							<span className="mono">revision {shortSha(content.revision)}</span>
						</>
					) : null}
				</div>
			</div>
			<div className="file-preview__body">
				{loading ? (
					<div className="file-preview__message">
						<span className="spinner" /> 正在读取文件…
					</div>
				) : error ? (
					<div className="file-preview__message file-preview__message--error">{error}</div>
				) : kind === "image" ? (
					<ImagePreview workspaceId={workspaceId} path={tab.path} />
				) : kind === "document" ? (
					<DocumentPreview workspaceId={workspaceId} path={tab.path} />
				) : kind === "binary" ? (
					<div className="file-preview__message">
						该文件格式暂不支持预览。当前支持 Markdown、图片、代码、PDF、Word、Excel 和 PowerPoint。
					</div>
				) : kind === "markdown" && !markdownSource && content ? (
					<div className="file-preview__markdown">
						<Markdown text={content.content} />
					</div>
				) : content ? (
					<Editor
						path={`preview:///${workspaceId}/${tab.path}`}
						language={languageForPath(tab.path)}
						value={content.content}
						theme={BUILD_LIGHT}
						beforeMount={defineBuildTheme}
						options={{ ...editorOptions(), readOnly: content.truncated || saving }}
						onChange={(value) => {
							if (value !== undefined && !content.truncated && !saving) onChange(value);
						}}
					/>
				) : null}
			</div>
			{textPreview ? (
				<div className="file-preview__pager">
					<span>
						已读取 0 – {content?.nextOffset ?? 0} 字节 · offset {content?.offset ?? 0}
						{content?.size !== undefined ? ` · 共 ${formatBytes(content.size)}` : ""}
					</span>
					<button
						type="button"
						className="link"
						disabled={!content?.truncated}
						onClick={onPage}
						style={content?.truncated ? undefined : { color: "var(--text-4)" }}
					>
						读取更多 →
					</button>
				</div>
			) : null}
		</div>
	);
}

export function FilesView({
	workspaceId,
	workspace,
	onNewSession,
	openRequest,
	leftOpen,
	rightOpen,
}: {
	workspaceId: string;
	workspace: Workspace | undefined;
	onNewSession: () => void;
	openRequest?: { path: string; id: number };
	leftOpen: boolean;
	rightOpen: boolean;
}) {
	const toast = useToast();
	const addReference = useAppStore((state) => state.addReference);
	const setView = useAppStore((state) => state.setView);
	const sessionId = useAppStore((state) => state.sessionId);
	const client = useQueryClient();
	const rootRef = useRef<HTMLDivElement>(null);
	const containerWidth = useElementWidth(rootRef);
	const [leftPref, setLeftPref] = useStoredPaneWidth("files.left", 200);
	const [rightPref, setRightPref] = useStoredPaneWidth("files.right", 200);
	const [treeOpen, setTreeOpen] = useStoredPaneOpen("files.tree", true);
	const [searchOpen, setSearchOpen] = useStoredPaneOpen("files.search", true);
	const treeVisible = leftOpen && treeOpen;
	const searchVisible = rightOpen && searchOpen;
	const container = containerWidth || 680;
	const minCenter = 220;
	const minLeft = 160;
	const minRight = 180;
	const maxLeftLimit = Math.max(minLeft, Math.min(380, container - minRight - minCenter));
	const leftWidth = clampPaneWidth(leftPref, minLeft, maxLeftLimit);
	const maxRightLimit = Math.max(minRight, Math.min(360, container - leftWidth - minCenter));
	const rightWidth = clampPaneWidth(rightPref, minRight, maxRightLimit);
	const paneStyle = {
		"--left-w": treeVisible ? `${leftWidth}px` : "0px",
		"--right-w": searchVisible ? `${rightWidth}px` : "0px",
	} as CSSProperties;
	const [tabs, setTabs] = useState<PreviewTab[]>([]);
	const [activePath, setActivePath] = useState("");
	const [contents, setContents] = useState<Record<string, PreviewContent>>({});
	const [loadingPath, setLoadingPath] = useState("");
	const [error, setError] = useState("");
	const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(() => new Set());
	const [saving, setSaving] = useState(false);
	const [discardPath, setDiscardPath] = useState<string>();
	const [searchMode, setSearchMode] = useState<"name" | "content">("name");
	const [searchInput, setSearchInput] = useState("");
	const [searchQuery, setSearchQuery] = useState("");
	const [newFileOpen, setNewFileOpen] = useState(false);
	const [newFilePath, setNewFilePath] = useState("");
	const [newFileContent, setNewFileContent] = useState("");
	const [newFileError, setNewFileError] = useState("");
	const [creatingFile, setCreatingFile] = useState(false);

	const refreshTree = () => {
		void client.invalidateQueries({ queryKey: ["tree", workspaceId] });
		void client.invalidateQueries({ queryKey: ["files-search", workspaceId] });
	};
	useWorkspaceEvents(workspaceId, refreshTree);

	useEffect(() => {
		const timer = setTimeout(() => setSearchQuery(searchInput.trim()), 320);
		return () => clearTimeout(timer);
	}, [searchInput]);

	useEffect(() => {
		setTabs([]);
		setActivePath("");
		setContents({});
		setDirtyPaths(new Set());
	}, []);

	const root = useQuery({
		queryKey: ["tree", workspaceId, "."],
		enabled: Boolean(workspaceId),
		queryFn: () => api<FileEntry[]>(`/workspaces/${workspaceId}/files?path=.`),
	});
	const search = useQuery({
		queryKey: ["files-search", workspaceId, searchMode, searchQuery],
		enabled: Boolean(workspaceId) && searchQuery.length > 0,
		queryFn: () =>
			api<FileEntry[]>(
				`/workspaces/${workspaceId}/files/search?q=${encodeURIComponent(searchQuery)}&mode=${searchMode}&limit=50`,
			),
	});

	const activeTab = tabs.find((tab) => tab.path === activePath);
	const activeContent = contents[activePath];

	const openFile = async (entry: FileEntry | { path: string; name: string; size?: number; modifiedAt?: string }) => {
		if (!workspaceId) return;
		const path = entry.path;
		setTabs((current) =>
			current.some((tab) => tab.path === path)
				? current
				: [...current, { path, name: entry.name, entry: "directory" in entry ? entry : undefined }],
		);
		setActivePath(path);
		setError("");
		const kind = previewKind(path);
		if (kind !== "code" && kind !== "markdown") {
			setLoadingPath("");
			return;
		}
		if (contents[path]) return;
		setLoadingPath(path);
		try {
			const file = await api<FileContent>(`/workspaces/${workspaceId}/file?path=${encodeURIComponent(path)}`);
			setContents((current) => ({
				...current,
				[path]: {
					content: file.content,
					revision: file.revision,
					truncated: Boolean(file.truncated),
					offset: 0,
					nextOffset: new TextEncoder().encode(file.content).length,
					size: "size" in entry ? entry.size : new TextEncoder().encode(file.content).length,
				},
			}));
		} catch (failure) {
			setError(errorMessage(failure));
		} finally {
			setLoadingPath("");
		}
	};

	const openFileRef = useRef(openFile);
	openFileRef.current = openFile;
	useEffect(() => {
		if (!openRequest) return;
		void openFileRef.current({ path: openRequest.path, name: baseName(openRequest.path) });
	}, [openRequest]);

	const loadMore = async () => {
		if (!activePath || !activeContent) return;
		try {
			const page = await api<{ content: string; nextOffset: number; done: boolean; size: number }>(
				`/workspaces/${workspaceId}/file/page?path=${encodeURIComponent(activePath)}&offset=${activeContent.nextOffset}&limit=65536`,
			);
			setContents((current) => ({
				...current,
				[activePath]: {
					...activeContent,
					content: activeContent.content + page.content,
					truncated: !page.done,
					offset: activeContent.nextOffset,
					nextOffset: page.nextOffset,
					size: page.size,
				},
			}));
		} catch (failure) {
			toast.push(errorMessage(failure), "error");
		}
	};

	const removeTab = (path: string) => {
		setTabs((current) => {
			const remaining = current.filter((tab) => tab.path !== path);
			if (activePath === path) setActivePath(remaining.at(-1)?.path ?? "");
			return remaining;
		});
		setDirtyPaths((current) => {
			const next = new Set(current);
			next.delete(path);
			return next;
		});
		setDiscardPath(undefined);
	};

	const closeTab = (path: string) => {
		if (dirtyPaths.has(path)) {
			setDiscardPath(path);
			return;
		}
		removeTab(path);
	};

	const saveActive = async () => {
		if (!activePath || !activeContent || !dirtyPaths.has(activePath) || saving) return;
		setSaving(true);
		try {
			const saved = await api<FileContent>(
				`/workspaces/${workspaceId}/file`,
				{
					path: activePath,
					content: activeContent.content,
					revision: activeContent.revision,
				},
				"PUT",
			);
			const size = new TextEncoder().encode(saved.content).length;
			setContents((current) => ({
				...current,
				[activePath]: {
					...activeContent,
					content: saved.content,
					revision: saved.revision,
					truncated: Boolean(saved.truncated),
					offset: 0,
					nextOffset: size,
					size,
				},
			}));
			setDirtyPaths((current) => {
				const next = new Set(current);
				next.delete(activePath);
				return next;
			});
			refreshTree();
			toast.push(`已保存 ${activePath}`);
		} catch (failure) {
			toast.push(errorMessage(failure), "error");
		} finally {
			setSaving(false);
		}
	};

	const saveRef = useRef<() => void>(() => undefined);
	saveRef.current = () => {
		void saveActive();
	};
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
				if (useAppStore.getState().activeTool !== "files") return;
				event.preventDefault();
				saveRef.current();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, []);

	const createFile = async () => {
		const path = newFilePath.trim().replace(/^\/+/u, "");
		if (!path) return;
		setCreatingFile(true);
		setNewFileError("");
		try {
			const content = newFileContent || "\n";
			const bytes = new TextEncoder().encode(content);
			let binary = "";
			for (const byte of bytes) binary += String.fromCharCode(byte);
			await api(`/workspaces/${workspaceId}/file/upload`, {
				path,
				contentBase64: btoa(binary),
				overwrite: false,
			});
			refreshTree();
			setNewFileOpen(false);
			setNewFilePath("");
			setNewFileContent("");
			toast.push(`已创建 ${path}`);
			await openFile({ path, name: baseName(path) });
		} catch (failure) {
			setNewFileError(errorMessage(failure));
		} finally {
			setCreatingFile(false);
		}
	};

	const referenceActive = () => {
		if (!activePath) return;
		addReference(activePath);
		toast.push(`已加入引用：${activePath}`);
	};

	return (
		<div
			ref={rootRef}
			className={`view-surface files-view ${treeVisible ? "" : "is-left-collapsed"} ${
				searchVisible ? "" : "is-right-collapsed"
			}`}
			style={paneStyle}
		>
			<aside className="file-tree" aria-label="资源管理器">
				<div className="file-tree__head">
					<span>资源管理器</span>
					<div className="file-tree__actions">
						<IconButton
							label="新建文件"
							size="sm"
							onClick={() => {
								setNewFileError("");
								setNewFileOpen(true);
							}}
						>
							<FilePlus2 size={14} />
						</IconButton>
						<IconButton label="刷新" size="sm" onClick={refreshTree}>
							<RefreshCw size={13} />
						</IconButton>
					</div>
				</div>
				<div className="file-tree__list">
					{root.isLoading ? (
						<div className="file-tree__message">
							<span className="spinner" /> 正在读取目录…
						</div>
					) : root.isError ? (
						<div className="file-tree__message file-tree__message--error">{errorMessage(root.error)}</div>
					) : (root.data ?? []).length === 0 ? (
						<div className="file-tree__message">工作区为空</div>
					) : (
						(root.data ?? []).map((entry) => (
							<TreeNode
								key={entry.path}
								workspaceId={workspaceId}
								entry={entry}
								level={0}
								onOpenFile={(file) => void openFile(file)}
							/>
						))
					)}
				</div>
				{workspace ? <div className="file-tree__path">{workspace.path}</div> : null}
			</aside>

			<section className="file-preview-column">
				{!activeTab ? (
					<div className="file-preview__layoutbar">
						<span>文件预览</span>
						<div className="file-preview__tabs-actions">
							<IconButton
								label={treeVisible ? "收起文件树" : "展开文件树"}
								size="sm"
								active={!treeVisible}
								onClick={() => setTreeOpen(!treeOpen)}
							>
								{treeVisible ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
							</IconButton>
							<IconButton
								label={searchVisible ? "收起文件搜索" : "展开文件搜索"}
								size="sm"
								active={!searchVisible}
								onClick={() => setSearchOpen(!searchOpen)}
							>
								{searchVisible ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
							</IconButton>
						</div>
					</div>
				) : null}
				{activeTab ? (
					<FilePreview
						workspaceId={workspaceId}
						tab={activeTab}
						tabs={tabs}
						content={activeContent}
						loading={loadingPath === activeTab.path}
						error={error}
						kind={previewKind(activeTab.path)}
						dirty={dirtyPaths.has(activeTab.path)}
						saving={saving}
						treeVisible={treeVisible}
						searchVisible={searchVisible}
						onToggleTree={() => setTreeOpen(!treeOpen)}
						onToggleSearch={() => setSearchOpen(!searchOpen)}
						onChange={(value) => {
							if (!activePath || !activeContent) return;
							setContents((current) => ({
								...current,
								[activePath]: { ...activeContent, content: value },
							}));
							setDirtyPaths((current) => new Set(current).add(activePath));
						}}
						onSave={() => void saveActive()}
						onActivate={setActivePath}
						onClose={closeTab}
						onPage={() => void loadMore()}
					/>
				) : (
					<div className="file-preview__empty">
						<FileText size={24} />
						<div className="file-preview__empty-title">选择一个文件预览</div>
						<div className="file-preview__empty-hint">
							{treeVisible && searchVisible
								? "从左侧目录树或右侧搜索结果打开文件，文本与代码可直接编辑并保存。"
								: treeVisible
									? "从左侧目录树打开文件，文本与代码可直接编辑并保存。"
									: searchVisible
										? "从右侧搜索结果打开文件，文本与代码可直接编辑并保存。"
										: "使用顶栏搜索（Ctrl K）打开文件，文本与代码可直接编辑并保存。"}
						</div>
					</div>
				)}
			</section>

			<aside className="file-search" aria-label="搜索文件">
				<div className="file-search__head">
					<span>搜索文件</span>
					<Segmented
						value={searchMode}
						onChange={(value) => setSearchMode(value)}
						options={[
							{ value: "name", label: "名称" },
							{ value: "content", label: "内容" },
						]}
					/>
				</div>
				<div className="file-search__input">
					<Search size={13} />
					<input
						value={searchInput}
						onChange={(event) => setSearchInput(event.target.value)}
						placeholder={searchMode === "name" ? "按名称搜索文件" : "按内容搜索"}
						spellCheck={false}
					/>
					{search.data ? <span className="file-search__hits">{search.data.length} 命中</span> : null}
				</div>
				<div className="file-search__results">
					{searchQuery.length === 0 ? (
						<div className="file-search__hint">输入关键词后按名称或内容搜索工作区文件。</div>
					) : search.isLoading ? (
						<div className="file-search__hint">
							<span className="spinner" /> 搜索中…
						</div>
					) : search.isError ? (
						<div className="file-search__hint file-search__hint--error">{errorMessage(search.error)}</div>
					) : (search.data ?? []).length === 0 ? (
						<div className="file-search__hint">没有匹配的文件</div>
					) : (
						(search.data ?? []).map((entry) => (
							<button
								key={entry.path}
								type="button"
								className="search-result"
								onClick={() => void openFile(entry)}
							>
								<span className="search-result__path">
									{entry.path}
									{searchMode === "content" ? <span className="search-result__badge">内容</span> : null}
								</span>
								<span className="search-result__meta">
									{entry.directory ? "目录" : formatBytes(entry.size)} · {formatDateTime(entry.modifiedAt)}
								</span>
							</button>
						))
					)}
				</div>
				<div className="file-info">
					<div className="file-info__title">文件信息</div>
					{activeTab ? (
						<>
							<div className="kv">
								<span className="kv__k">路径</span>
								<span className="kv__v mono">{activeTab.path}</span>
							</div>
							<div className="kv">
								<span className="kv__k">大小</span>
								<span className="kv__v">
									{activeContent?.size !== undefined
										? formatBytes(activeContent.size)
										: activeTab.entry?.size !== undefined
											? formatBytes(activeTab.entry.size)
											: "—"}
									{activeContent ? ` · ${activeContent.content.split("\n").length} 行` : ""}
								</span>
							</div>
							<div className="kv">
								<span className="kv__k">修改</span>
								<span className="kv__v">
									{activeTab.entry ? formatDateTime(activeTab.entry.modifiedAt) : "—"}
								</span>
							</div>
							<div className="kv">
								<span className="kv__k">revision</span>
								<span className="kv__v mono">{shortSha(activeContent?.revision) || "—"}</span>
							</div>
							<div className="kv">
								<span className="kv__k">权限</span>
								<span className="kv__v">
									{activeContent?.truncated
										? "只读 · 文件过大"
										: previewKind(activeTab.path) === "code" || previewKind(activeTab.path) === "markdown"
											? "可编辑 · 工作区内"
											: "只读预览 · 工作区内"}
								</span>
							</div>
						</>
					) : (
						<div className="file-info__empty">打开文件后显示路径、大小与 revision。</div>
					)}
					<div className="file-info__actions">
						<Button
							variant="secondary"
							size="sm"
							disabled={!activeTab}
							onClick={() => {
								referenceActive();
								if (!sessionId) onNewSession();
								else setView("sessions");
							}}
						>
							在此文件中对话
						</Button>
						<Button variant="secondary" size="sm" disabled={!activeTab} onClick={referenceActive}>
							加入引用
						</Button>
					</div>
				</div>
			</aside>
			{treeVisible ? (
				<PaneResizer
					side="left"
					width={leftWidth}
					min={minLeft}
					max={maxLeftLimit}
					onResize={setLeftPref}
					onReset={() => setLeftPref(200)}
					label="调整文件树宽度"
				/>
			) : null}
			{searchVisible ? (
				<PaneResizer
					side="right"
					width={rightWidth}
					min={minRight}
					max={maxRightLimit}
					onResize={setRightPref}
					onReset={() => setRightPref(200)}
					label="调整文件搜索栏宽度"
				/>
			) : null}
			<Modal
				open={Boolean(discardPath)}
				onClose={() => setDiscardPath(undefined)}
				title="放弃未保存的修改？"
				footer={
					<>
						<Button variant="secondary" onClick={() => setDiscardPath(undefined)}>
							取消
						</Button>
						<Button
							variant="danger"
							onClick={() => {
								if (discardPath) removeTab(discardPath);
							}}
						>
							放弃修改
						</Button>
					</>
				}
			>
				<div className="discard-dialog">
					<span className="mono">{discardPath}</span> 的修改尚未保存。
				</div>
			</Modal>
			<Modal
				open={newFileOpen}
				onClose={() => setNewFileOpen(false)}
				title="新建文件"
				footer={
					<>
						<Button variant="secondary" onClick={() => setNewFileOpen(false)}>
							取消
						</Button>
						<Button
							variant="primary"
							disabled={!newFilePath.trim() || creatingFile}
							onClick={() => void createFile()}
						>
							{creatingFile ? "正在创建…" : "创建文件"}
						</Button>
					</>
				}
			>
				<Field label="路径" hint="相对工作区根目录，例如 src/auth/guard.ts">
					<TextInput
						value={newFilePath}
						onChange={(event) => setNewFilePath(event.target.value)}
						placeholder="src/auth/guard.ts"
						spellCheck={false}
						onKeyDown={(event) => {
							if (event.key === "Enter" && newFilePath.trim()) void createFile();
						}}
					/>
				</Field>
				<Field label="初始内容（可选）">
					<textarea
						className="textarea"
						rows={6}
						value={newFileContent}
						onChange={(event) => setNewFileContent(event.target.value)}
						placeholder="留空则创建只包含换行的空文件"
						spellCheck={false}
					/>
				</Field>
				{newFileError ? <div className="form-error">{newFileError}</div> : null}
			</Modal>
		</div>
	);
}
