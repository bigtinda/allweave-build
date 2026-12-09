import type {
	AccessMode,
	ModelOption,
	QueuedMessage,
	SessionDetail,
	SessionSummary,
	ThinkingLevel,
} from "@allweave/protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ArrowUp,
	Box,
	Check,
	ChevronDown,
	FileText,
	Image,
	Pencil,
	Plus,
	SendHorizontal,
	ShieldCheck,
	Square,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ModelPicker } from "../../components/ModelPicker.tsx";
import { Popover, Spinner, useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { formatBytes, formatCount } from "../../services/format.ts";
import { useAppStore } from "../../stores/app.ts";

const THINKING_LEVELS: Array<{ value: ThinkingLevel; label: string }> = [
	{ value: "off", label: "关闭" },
	{ value: "minimal", label: "极简" },
	{ value: "low", label: "低" },
	{ value: "medium", label: "中" },
	{ value: "high", label: "高" },
	{ value: "xhigh", label: "极高" },
	{ value: "max", label: "最大" },
];

const ACCESS_MODES: Array<{ value: AccessMode; label: string; hint: string }> = [
	{ value: "plan", label: "plan", hint: "只读，先出方案不动文件" },
	{ value: "ask", label: "ask", hint: "每步操作都要确认" },
	{ value: "auto", label: "auto", hint: "由同一模型审查后放行，审查未通过才询问你" },
	{ value: "full", label: "full", hint: "全部放行，不再询问" },
];

interface TextAttachment {
	name: string;
	size: number;
	content: string;
}

interface ImageAttachment {
	name: string;
	size: number;
	path: string;
	mimeType: string;
}

interface SavedAttachment {
	name: string;
	path: string;
	size: number;
	mimeType: string;
}

function isImage(file: File): boolean {
	return ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type);
}

function draftKey(sessionId: string): string {
	return `build.composer.${sessionId}`;
}

function queuedImages(item: QueuedMessage): ImageAttachment[] {
	return (item.images ?? []).map((image) => ({
		name: image.name,
		size: 0,
		path: image.path ?? "",
		mimeType: image.mimeType,
	}));
}

function queuedText(item: QueuedMessage): TextAttachment[] {
	return (item.attachments ?? []).map((attachment) => ({
		name: attachment.name,
		size: attachment.content.length,
		content: attachment.content,
	}));
}

export function Composer({ session }: { session: SessionDetail }) {
	const client = useQueryClient();
	const toast = useToast();
	const references = useAppStore((state) => state.references);
	const removeReference = useAppStore((state) => state.removeReference);
	const clearReferences = useAppStore((state) => state.clearReferences);
	const [text, setText] = useState("");
	const [attachments, setAttachments] = useState<TextAttachment[]>([]);
	const [images, setImages] = useState<ImageAttachment[]>([]);
	const [uploading, setUploading] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [modelOpen, setModelOpen] = useState(false);
	const [accessOpen, setAccessOpen] = useState(false);
	const [thinkingOpen, setThinkingOpen] = useState(false);
	const [editingId, setEditingId] = useState<string | undefined>();
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const plusRef = useRef<HTMLButtonElement>(null);
	const modelRef = useRef<HTMLButtonElement>(null);
	const accessRef = useRef<HTMLButtonElement>(null);
	const thinkingRef = useRef<HTMLButtonElement>(null);
	const draggingRef = useRef(0);

	const models = useQuery({
		queryKey: ["models", session.id],
		queryFn: () => api<ModelOption[]>(`/models?sessionId=${session.id}`),
		staleTime: 30_000,
	});

	const modelRefreshed = useRef(false);
	useEffect(() => {
		if (modelRefreshed.current) return;
		if (!session.model && (models.data?.length ?? 0) > 0) {
			modelRefreshed.current = true;
			void client.invalidateQueries({ queryKey: ["session", session.id] });
		}
	}, [client, models.data, session.id, session.model]);

	const modelMutation = useMutation({
		mutationFn: (input: { provider: string; modelId: string; thinkingLevel?: ThinkingLevel }) =>
			api<SessionDetail>(`/sessions/${session.id}/model`, input, "PUT"),
		onSuccess: (detail) => {
			client.setQueryData(["session", session.id], detail);
			void client.invalidateQueries({ queryKey: ["sessions"] });
			setModelOpen(false);
			setThinkingOpen(false);
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const accessMutation = useMutation({
		mutationFn: (accessMode: AccessMode) =>
			api<SessionDetail>(`/sessions/${session.id}/access-mode`, { accessMode }, "PUT"),
		onSuccess: (detail) => {
			client.setQueryData(["session", session.id], detail);
			void client.invalidateQueries({ queryKey: ["sessions"] });
			setAccessOpen(false);
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const clearDraft = () => {
		setText("");
		setAttachments([]);
		setImages([]);
		clearReferences();
		try {
			localStorage.removeItem(draftKey(session.id));
		} catch {
			// Ignore.
		}
	};

	const finish = () => {
		clearDraft();
		setEditingId(undefined);
		void client.invalidateQueries({ queryKey: ["session", session.id] });
		void client.invalidateQueries({ queryKey: ["sessions"] });
		textareaRef.current?.focus();
	};

	const send = useMutation({
		mutationFn: async (): Promise<{ title?: string }> => {
			const trimmed = text.trim();
			if (!trimmed) throw new Error("请输入消息");
			const payload = {
				text: trimmed,
				attachments: attachments.map((attachment) => ({
					name: attachment.name,
					content: attachment.content,
				})),
				references,
				images: images.map((image) => ({
					name: image.name,
					mimeType: image.mimeType,
					path: image.path,
				})),
			};
			if (editingId) {
				await api(`/sessions/${session.id}/queue/${editingId}`, payload, "PUT");
				return {};
			}
			if (session.status === "running" || session.status === "approval") {
				await api(`/sessions/${session.id}/queue`, payload);
				return {};
			}
			return api<{ accepted: boolean; title?: string }>(`/sessions/${session.id}/messages`, {
				...payload,
				interrupt: false,
			});
		},
		onSuccess: (result) => {
			if (result?.title) {
				const title = result.title;
				client.setQueryData<SessionDetail>(["session", session.id], (current) =>
					current ? { ...current, title } : current,
				);
				client.setQueryData<SessionSummary[]>(["sessions"], (current) =>
					current?.map((entry) => (entry.id === session.id ? { ...entry, title } : entry)),
				);
			}
			finish();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const stop = useMutation({
		mutationFn: () => api(`/sessions/${session.id}/abort`, {}),
		onSuccess: () => {
			toast.push("已请求停止当前运行");
			void client.invalidateQueries({ queryKey: ["session", session.id] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const queue = session.queue ?? [];
	useEffect(() => {
		if (editingId && !queue.some((item) => item.id === editingId)) setEditingId(undefined);
	}, [editingId, queue]);

	const queueSend = useMutation({
		mutationFn: (itemId: string) => api(`/sessions/${session.id}/queue/${itemId}/send`, {}),
		onSuccess: () => void client.invalidateQueries({ queryKey: ["session", session.id] }),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	const queueRemove = useMutation({
		mutationFn: (itemId: string) => api(`/sessions/${session.id}/queue/${itemId}`, undefined, "DELETE"),
		onSuccess: () => {
			if (editingId) setEditingId(undefined);
			void client.invalidateQueries({ queryKey: ["session", session.id] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	useEffect(() => {
		try {
			setText(localStorage.getItem(draftKey(session.id)) ?? "");
		} catch {
			setText("");
		}
		setAttachments([]);
		setImages([]);
		setEditingId(undefined);
	}, [session.id]);

	useEffect(() => {
		try {
			if (text) localStorage.setItem(draftKey(session.id), text);
			else localStorage.removeItem(draftKey(session.id));
		} catch {
			// Ignore.
		}
	}, [text, session.id]);

	const addFiles = async (files: File[]) => {
		const accepted: TextAttachment[] = [];
		const imageFiles: File[] = [];
		for (const file of files) {
			if (file.size > 32 * 1024 * 1024) {
				toast.push(`${file.name} 超过单次 32 MB 限制`, "error");
				continue;
			}
			if (isImage(file)) {
				imageFiles.push(file);
				continue;
			}
			const content = await file.text().catch(() => "");
			if (content.length > 100_000) {
				toast.push(`${file.name} 文本超过 100k 字符，无法作为附件`, "error");
				continue;
			}
			accepted.push({ name: file.name, size: file.size, content });
		}
		if (accepted.length) setAttachments((current) => [...current, ...accepted]);
		if (imageFiles.length) {
			setUploading(true);
			try {
				const uploaded: ImageAttachment[] = [];
				for (const file of imageFiles) {
					const response = await fetch(
						`/api/sessions/${session.id}/attachments?name=${encodeURIComponent(file.name)}&kind=image`,
						{
							method: "POST",
							headers: { "Content-Type": "application/octet-stream" },
							body: await file.arrayBuffer(),
							credentials: "same-origin",
						},
					);
					const data: unknown = await response.json();
					if (!response.ok) {
						const message =
							typeof data === "object" && data && "error" in data ? String(data.error) : "图片上传失败";
						throw new Error(message);
					}
					const saved = data as SavedAttachment;
					uploaded.push({
						name: saved.name,
						size: saved.size,
						path: saved.path,
						mimeType: saved.mimeType,
					});
				}
				setImages((current) => [...current, ...uploaded]);
			} catch (error) {
				toast.push(errorMessage(error), "error");
			} finally {
				setUploading(false);
			}
		}
	};

	const editQueued = (item: QueuedMessage) => {
		setEditingId(item.id);
		setText(item.text);
		setAttachments(queuedText(item));
		setImages(queuedImages(item));
		clearReferences();
		for (const reference of item.references ?? []) {
			useAppStore.getState().addReference(reference);
		}
		textareaRef.current?.focus();
	};

	const cancelEditing = () => {
		setEditingId(undefined);
		clearDraft();
	};

	const currentModel = session.model;
	const availableModels = (models.data ?? []).filter((model) => model.available);
	const access = ACCESS_MODES.find((mode) => mode.value === session.accessMode) ?? ACCESS_MODES[2];
	const thinking = THINKING_LEVELS.find((level) => level.value === session.thinkingLevel) ?? THINKING_LEVELS[3];
	const running = session.status === "running" || session.status === "approval";
	const hasDraft = text.trim().length > 0 || attachments.length > 0 || images.length > 0;
	const canSend = text.trim().length > 0 && !send.isPending && !uploading;
	const showStop = running && !hasDraft && !editingId;

	const context = session.context;
	const contextWindow = context?.window ?? session.model?.contextWindow;
	const usedTokens = context?.used;
	const cacheRead = context?.cacheRead ?? 0;
	const hitRate = usedTokens && usedTokens > 0 ? cacheRead / usedTokens : undefined;
	const remainingTokens =
		usedTokens === undefined || contextWindow === undefined ? undefined : Math.max(0, contextWindow - usedTokens);
	const contextLabel =
		usedTokens === undefined
			? contextWindow === undefined
				? "暂无"
				: `— / ${formatCount(contextWindow)}`
			: contextWindow === undefined
				? formatCount(usedTokens)
				: `${formatCount(usedTokens)} / ${formatCount(contextWindow)}`;

	const changeThinking = (level: ThinkingLevel) => {
		if (!currentModel) {
			toast.push("请先选择一个模型");
			return;
		}
		modelMutation.mutate({
			provider: currentModel.provider,
			modelId: currentModel.id,
			thinkingLevel: level,
		});
	};

	return (
		<div className="composer">
			{queue.length ? (
				<div className="composer__queue">
					<div className="composer__queue-head">
						<span>待发送 {queue.length} 条</span>
						<span>{running ? "当前任务结束后自动发送" : "会话空闲，可立即发送"}</span>
					</div>
					{queue.map((item) => {
						const exact = item.attachments?.length || item.images?.length;
						return (
							<div key={item.id} className={`queue-item ${item.id === editingId ? "queue-item--editing" : ""}`}>
								<div className="queue-item__text">{item.text}</div>
								{exact ? (
									<div className="queue-item__meta">
										{item.attachments?.length ? <span>{item.attachments.length} 个附件</span> : null}
										{item.images?.length ? <span>{item.images.length} 张图片</span> : null}
									</div>
								) : null}
								<div className="queue-item__actions">
									<button
										type="button"
										className="queue-item__action queue-item__action--primary"
										disabled={queueSend.isPending || Boolean(exact && running)}
										title={
											exact && running
												? "带附件的消息要等当前任务结束后才会发送"
												: "立即追加到当前任务，不打断它"
										}
										onClick={() => queueSend.mutate(item.id)}
									>
										<SendHorizontal size={10} />
										立即发送
									</button>
									<button type="button" className="queue-item__action" onClick={() => editQueued(item)}>
										<Pencil size={10} />
										修改
									</button>
									<button
										type="button"
										className="queue-item__action queue-item__action--danger"
										disabled={queueRemove.isPending}
										onClick={() => queueRemove.mutate(item.id)}
									>
										<Trash2 size={10} />
										删除
									</button>
								</div>
							</div>
						);
					})}
				</div>
			) : null}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: this is a drop zone; the textarea and buttons inside are the controls. */}
			<div
				className={`composer__box ${dragging ? "composer__box--dragging" : ""}`}
				onDragEnter={(event) => {
					event.preventDefault();
					draggingRef.current += 1;
					setDragging(true);
				}}
				onDragOver={(event) => event.preventDefault()}
				onDragLeave={(event) => {
					event.preventDefault();
					draggingRef.current = Math.max(0, draggingRef.current - 1);
					if (draggingRef.current === 0) setDragging(false);
				}}
				onDrop={(event) => {
					event.preventDefault();
					draggingRef.current = 0;
					setDragging(false);
					void addFiles(Array.from(event.dataTransfer.files));
				}}
			>
				{editingId ? (
					<div className="composer__editing">
						<span>正在修改队列消息，发送后仍保留在原位置</span>
						<button type="button" className="composer__editing-cancel" onClick={cancelEditing}>
							取消
						</button>
					</div>
				) : null}
				<div className="composer__inner">
					<textarea
						ref={textareaRef}
						className="composer__input"
						value={text}
						placeholder="描述要改什么；也可以把文件拖进来，或在运行中追加指令"
						rows={1}
						spellCheck={false}
						onChange={(event) => setText(event.target.value)}
						onKeyDown={(event) => {
							if (event.nativeEvent.isComposing) return;
							if (event.key === "Enter" && !event.shiftKey) {
								event.preventDefault();
								if (canSend) send.mutate();
							}
						}}
						aria-label="消息输入"
					/>
					<div className="composer__hintline">拖拽文件即可添加附件 · 数量不限，单次总计 ≤ 32 MB</div>
					{attachments.length || images.length || references.length || uploading ? (
						<div className="composer__chips">
							{images.map((image) => (
								<span className="attach-chip attach-chip--image" key={`img-${image.path}`}>
									<Image size={11} />
									<span className="truncate">{image.name}</span>
									<span className="attach-chip__size">{formatBytes(image.size)}</span>
									<button
										type="button"
										className="attach-chip__remove"
										aria-label={`移除 ${image.name}`}
										onClick={() =>
											setImages((current) => current.filter((entry) => entry.path !== image.path))
										}
									>
										<X size={10} />
									</button>
								</span>
							))}
							{attachments.map((attachment) => (
								<span className="attach-chip" key={`file-${attachment.name}`}>
									<FileText size={11} />
									<span className="truncate">{attachment.name}</span>
									<span className="attach-chip__size">{formatBytes(attachment.size)}</span>
									<button
										type="button"
										className="attach-chip__remove"
										aria-label={`移除 ${attachment.name}`}
										onClick={() =>
											setAttachments((current) => current.filter((entry) => entry.name !== attachment.name))
										}
									>
										<X size={10} />
									</button>
								</span>
							))}
							{references.map((reference) => (
								<button
									type="button"
									className="ref-chip"
									key={`ref-${reference}`}
									onClick={() => removeReference(reference)}
									title="移除引用"
								>
									@ {reference}
									<X size={10} />
								</button>
							))}
							{uploading ? (
								<span className="attach-chip">
									<Spinner /> 上传图片…
								</span>
							) : null}
						</div>
					) : null}
					<input
						ref={fileInputRef}
						type="file"
						multiple
						hidden
						onChange={(event) => {
							const files = Array.from(event.target.files ?? []);
							event.target.value = "";
							void addFiles(files);
						}}
					/>
				</div>
				<div className="composer__tools">
					<div className="composer__tool-group">
						<button
							ref={plusRef}
							type="button"
							className="icon-btn icon-btn--sm icon-btn--bordered"
							aria-label="添加附件"
							onClick={() => fileInputRef.current?.click()}
						>
							<Plus size={14} />
						</button>
						<button
							ref={modelRef}
							type="button"
							className="tool-select"
							onClick={() => setModelOpen((open) => !open)}
							aria-haspopup="dialog"
						>
							<Box size={11} />
							<span className="truncate">{currentModel?.name ?? "选择模型"}</span>
							<ChevronDown size={10} />
						</button>
						<button
							ref={accessRef}
							type="button"
							className="tool-select tool-select--access"
							onClick={() => setAccessOpen((open) => !open)}
							aria-haspopup="dialog"
						>
							<ShieldCheck size={11} />
							<span>{access.label}</span>
							<ChevronDown size={10} />
						</button>
					</div>
					<div className="composer__spacer" />
					<button
						ref={thinkingRef}
						type="button"
						className="tool-select tool-select--thinking"
						onClick={() => setThinkingOpen((open) => !open)}
						aria-haspopup="dialog"
					>
						思考 <span className="mono">{session.thinkingLevel}</span>
					</button>
					<button
						type="button"
						className={`composer__send ${showStop ? "composer__send--stop" : ""}`}
						aria-label={showStop ? "暂停" : editingId ? "保存队列消息" : running ? "加入队列" : "发送"}
						title={showStop ? "暂停当前任务" : running ? "加入队列" : "发送"}
						disabled={showStop ? stop.isPending : !canSend}
						onClick={() => (showStop ? stop.mutate() : send.mutate())}
					>
						{send.isPending || stop.isPending ? (
							<Spinner />
						) : showStop ? (
							<Square size={11} fill="currentColor" />
						) : (
							<ArrowUp size={15} />
						)}
					</button>
				</div>
			</div>
			<div className="composer__footer">
				<div className="composer__stats">
					<span title="最近一次请求使用的提示词 token">上下文 {contextLabel}</span>
					<span title="缓存命中占提示词的比例">
						命中率 {hitRate === undefined ? "—" : `${Math.round(hitRate * 100)}%`}
					</span>
					<span title="上下文窗口剩余空间">剩余 {formatCount(remainingTokens)}</span>
				</div>
				<div className="composer__shortcuts">
					<span>Ctrl K 搜索</span>
					<span>Cmd + Enter 发送</span>
				</div>
			</div>

			<Popover open={modelOpen} onClose={() => setModelOpen(false)} anchor={modelRef} width={340} align="start">
				<div className="pop__head">
					<span>选择模型</span>
					<span>{models.isLoading ? "加载中" : `${availableModels.length} 个可用`}</span>
				</div>
				{models.isLoading ? (
					<div className="pop__empty">正在读取模型目录…</div>
				) : availableModels.length === 0 ? (
					<div className="pop__empty">
						<div>没有可用模型</div>
						<button
							type="button"
							className="link"
							onClick={() => {
								setModelOpen(false);
								useAppStore.getState().setSettingsSection("models");
								useAppStore.getState().setView("settings");
							}}
						>
							前往设置接入供应商
						</button>
					</div>
				) : (
					<ModelPicker
						models={availableModels}
						current={currentModel ? { provider: currentModel.provider, id: currentModel.id } : undefined}
						onSelect={(model) => {
							modelMutation.mutate({ provider: model.provider, modelId: model.id });
						}}
					/>
				)}
			</Popover>

			<Popover open={accessOpen} onClose={() => setAccessOpen(false)} anchor={accessRef} width={300} align="start">
				<div className="pop__head">
					<span>权限模式</span>
					<span>Shift + Tab 切换</span>
				</div>
				{ACCESS_MODES.map((mode) => (
					<button
						key={mode.value}
						type="button"
						className={`pop__item ${session.accessMode === mode.value ? "pop__item--active" : ""}`}
						onClick={() => accessMutation.mutate(mode.value)}
					>
						<span style={{ minWidth: 0 }}>
							<span className="pop__item-title">{mode.label}</span>
							<span className="pop__item-sub">· {mode.hint}</span>
						</span>
						{session.accessMode === mode.value ? (
							<Check size={13} style={{ marginLeft: "auto", color: "var(--blue)" }} />
						) : null}
					</button>
				))}
			</Popover>

			<Popover
				open={thinkingOpen}
				onClose={() => setThinkingOpen(false)}
				anchor={thinkingRef}
				width={200}
				align="end"
			>
				<div className="pop__head">
					<span>思考等级</span>
					<span>当前 {thinking.label}</span>
				</div>
				{THINKING_LEVELS.map((level) => (
					<button
						key={level.value}
						type="button"
						className={`pop__item ${session.thinkingLevel === level.value ? "pop__item--active" : ""}`}
						onClick={() => changeThinking(level.value)}
					>
						<span>{level.label}</span>
						<span className="pop__item-end">{level.value}</span>
						{session.thinkingLevel === level.value ? <Check size={13} style={{ color: "var(--blue)" }} /> : null}
					</button>
				))}
			</Popover>
		</div>
	);
}
