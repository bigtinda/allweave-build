import type {
	AccessMode,
	ModelOption,
	ProviderLoginView,
	ProviderOption,
	Resources,
	SessionSummary,
	StorageSummary,
	ThinkingLevel,
	UsageSummary,
} from "@allweave/protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Cpu,
	Database,
	ExternalLink,
	Globe,
	HardDrive,
	Info,
	KeyRound,
	LogOut,
	MonitorSmartphone,
	Package,
	PanelLeftClose,
	PanelLeftOpen,
	Plus,
	RefreshCw,
	Settings,
	ShieldCheck,
	Smartphone,
	Sparkles,
	Terminal,
	X,
} from "lucide-react";
import QRCode from "qrcode";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { ModelPicker } from "../../components/ModelPicker.tsx";
import { clampPaneWidth, PaneResizer, useElementWidth, useStoredPaneWidth } from "../../components/PaneResizer.tsx";
import {
	Button,
	Checkbox,
	Field,
	IconButton,
	Modal,
	Popover,
	Radio,
	Spinner,
	TextInput,
	useToast,
} from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { formatBytes, formatCost, formatCount, formatDate, formatRelative } from "../../services/format.ts";
import { type DefaultModelPreference, type SettingsSection, useAppStore } from "../../stores/app.ts";
import { MarketplaceSection } from "../marketplace/MarketplaceSection.tsx";

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: typeof Settings }> = [
	{ id: "general", label: "通用", icon: Settings },
	{ id: "models", label: "模型与供应商", icon: Cpu },
	{ id: "permissions", label: "权限与审批", icon: ShieldCheck },
	{ id: "skills", label: "技能与插件", icon: Sparkles },
	{ id: "marketplace", label: "插件市场", icon: Package },
	{ id: "mcp", label: "MCP 与浏览器", icon: Globe },
	{ id: "remote", label: "手机访问", icon: Smartphone },
	{ id: "connect", label: "连接远程主机", icon: MonitorSmartphone },
	{ id: "update", label: "更新", icon: RefreshCw },
	{ id: "storage", label: "存储与备份", icon: Database },
	{ id: "usage", label: "用量与计费", icon: HardDrive },
];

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
	{ value: "auto", label: "auto", hint: "读改自动，执行命令前确认" },
	{ value: "full", label: "full", hint: "全部放行，不再询问" },
];

interface McpTrustStatus {
	path: string;
	configured: boolean;
	trusted: boolean;
	trustedAt?: string;
	servers: Array<{ name: string; transport: "stdio" | "http"; target: string; auth?: string }>;
	diagnostics: string[];
}

interface BackupEntry {
	name: string;
	createdAt?: string;
	size?: number;
}

function sectionTitle(id: SettingsSection): { title: string; description: string } {
	switch (id) {
		case "general":
			return { title: "通用", description: "本机工作台的基础信息与默认行为" };
		case "models":
			return { title: "模型与供应商", description: "选择默认模型与思考等级，管理本机可用的模型供应商凭据" };
		case "permissions":
			return { title: "权限与审批", description: "为每个新会话设置默认的权限边界与审批策略" };
		case "skills":
			return { title: "技能与插件", description: "查看当前会话可加载的技能、扩展与诊断信息" };
		case "marketplace":
			return { title: "插件市场", description: "安装与管理 MCP 服务、GitHub 技能和交互应用" };
		case "mcp":
			return { title: "MCP 与浏览器", description: "管理项目级 MCP 信任、可选浏览器部件与允许域名" };
		case "remote":
			return { title: "手机访问", description: "用局域网或 OpenTunnel 互联网隧道连接手机和其他电脑" };
		case "connect":
			return { title: "连接远程主机", description: "使用另一台 Windows/Linux 主机的访问地址和身份码打开远程工作台" };
		case "update":
			return { title: "更新", description: "检查并下载适用于本机的安装包" };
		case "storage":
			return { title: "存储与备份", description: "查看本机会话数据占用，压缩或导出可迁移的备份" };
		case "usage":
			return { title: "用量与计费", description: "按会话查看 token、缓存与模型费用" };
	}
}

function SettingsPage({
	title,
	description,
	action,
	children,
}: {
	title: string;
	description: string;
	action?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<div className="settings-page">
			<header className="settings-page__head">
				<div>
					<h1>{title}</h1>
					<p>{description}</p>
				</div>
				{action}
			</header>
			{children}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Models                                                              */
/* ------------------------------------------------------------------ */

function ProviderDialog({
	provider,
	models,
	onClose,
	onChanged,
}: {
	provider: ProviderOption;
	models: ModelOption[];
	onClose: () => void;
	onChanged: () => void;
}) {
	const toast = useToast();
	const [loginId, setLoginId] = useState<string | undefined>();
	const [answer, setAnswer] = useState("");
	const [modelPage, setModelPage] = useState(1);
	const providerModels = models.filter((model) => model.provider === provider.id);
	const pageSize = 8;
	const pageCount = Math.max(1, Math.ceil(providerModels.length / pageSize));
	const currentPage = Math.min(modelPage, pageCount);
	const start = useMutation({
		mutationFn: (type: "api_key" | "oauth") =>
			api<ProviderLoginView>("/provider-logins", { providerId: provider.id, type }),
		onSuccess: (login) => {
			setLoginId(login.id);
			setAnswer("");
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const login = useQuery({
		queryKey: ["provider-login", loginId],
		enabled: Boolean(loginId),
		queryFn: () => api<ProviderLoginView>(`/provider-logins/${loginId}`),
		refetchInterval: 1_000,
	});
	const reply = useMutation({
		mutationFn: (value: string) => api(`/provider-logins/${loginId}/answer`, { answer: value }),
		onSuccess: () => {
			setAnswer("");
			void login.refetch();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const logout = useMutation({
		mutationFn: () => api(`/providers/${provider.id}/credentials`, undefined, "DELETE"),
		onSuccess: () => {
			toast.push("已退出登录");
			onChanged();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});

	useEffect(() => {
		const view = login.data;
		if (!view) return;
		if (view.status === "succeeded") {
			toast.push(`${provider.name} 已接入`);
			onChanged();
			setLoginId(undefined);
		}
		if (view.status === "failed" || view.status === "cancelled") {
			toast.push(view.error ?? "登录未完成", "error");
			setLoginId(undefined);
		}
	}, [login.data, onChanged, provider.name, toast]);

	const activeLogin = login.data;
	const waiting = activeLogin?.status === "running" || activeLogin?.status === "waiting";

	return (
		<Modal
			open
			onClose={() => {
				if (loginId) void api(`/provider-logins/${loginId}`, undefined, "DELETE");
				onClose();
			}}
			title={provider.name}
			subtitle={`${provider.category} · ${providerModels.length} 个模型${provider.authSource ? ` · ${provider.authSource}` : ""}`}
			footer={
				<Button variant="secondary" onClick={onClose}>
					关闭
				</Button>
			}
		>
			<div className="provider-dialog">
				<div className="provider-dialog__status">
					<span className={`pill ${provider.configured ? "pill--ok" : "pill--quiet"}`}>
						{provider.configured ? "已配置" : "未配置"}
					</span>
					{provider.apiKey ? <span className="provider-dialog__hint">API Key</span> : null}
					{provider.oauth ? <span className="provider-dialog__hint">{provider.oauth.label}</span> : null}
				</div>
				{loginId && activeLogin ? (
					<div className="provider-login">
						<div className="provider-login__head">
							{waiting ? <Spinner /> : null}
							<span>
								{activeLogin.status === "running"
									? "正在登录…"
									: activeLogin.status === "waiting"
										? "等待输入…"
										: activeLogin.status}
							</span>
						</div>
						{activeLogin.notifications.map((notification) => (
							<div className="provider-login__note" key={JSON.stringify(notification)}>
								{notification.type === "info" ? notification.message : null}
								{notification.type === "progress" ? notification.message : null}
								{notification.type === "auth_url" ? (
									<a href={notification.url} target="_blank" rel="noreferrer" className="link">
										打开授权页面 <ExternalLink size={10} />
									</a>
								) : null}
								{notification.type === "device_code" ? (
									<div>
										验证码 <strong className="mono">{notification.userCode}</strong>{" "}
										<a href={notification.verificationUri} target="_blank" rel="noreferrer" className="link">
											<ExternalLink size={10} />
										</a>
									</div>
								) : null}
							</div>
						))}
						{activeLogin.prompt ? (
							<div className="provider-login__prompt">
								<div className="provider-login__message">{activeLogin.prompt.message}</div>
								{activeLogin.prompt.type === "select" ? (
									<div className="provider-login__options">
										{activeLogin.prompt.options.map((option) => (
											<Button
												key={option.id}
												variant="secondary"
												onClick={() => reply.mutate(option.id)}
												disabled={reply.isPending}
											>
												{option.label}
											</Button>
										))}
									</div>
								) : (
									<div className="provider-login__answer">
										<input
											className="field"
											type={activeLogin.prompt.type === "secret" ? "password" : "text"}
											value={answer}
											placeholder={activeLogin.prompt.placeholder ?? "输入凭据"}
											onChange={(event) => setAnswer(event.target.value)}
											onKeyDown={(event) => {
												if (event.key === "Enter" && answer) reply.mutate(answer);
											}}
										/>
										<Button
											variant="primary"
											disabled={!answer || reply.isPending}
											onClick={() => reply.mutate(answer)}
										>
											提交
										</Button>
									</div>
								)}
							</div>
						) : null}
					</div>
				) : (
					<div className="provider-dialog__actions">
						{provider.apiKey ? (
							<Button variant="primary" onClick={() => start.mutate("api_key")} disabled={start.isPending}>
								<KeyRound size={12} />
								{provider.configured ? "重新填写 API Key" : "填写 API Key"}
							</Button>
						) : null}
						{provider.oauth ? (
							<Button
								variant={provider.apiKey ? "secondary" : "primary"}
								onClick={() => start.mutate("oauth")}
								disabled={start.isPending}
							>
								{provider.oauth.label}
							</Button>
						) : null}
						{provider.configured ? (
							<Button variant="danger" onClick={() => logout.mutate()} disabled={logout.isPending}>
								<LogOut size={12} />
								退出登录
							</Button>
						) : null}
					</div>
				)}
				<div className="provider-dialog__models">
					<div className="provider-dialog__models-title">
						<span>模型（{providerModels.length}）</span>
						{pageCount > 1 ? (
							<span className="provider-dialog__page">
								<button
									type="button"
									aria-label="上一页"
									disabled={currentPage <= 1}
									onClick={() => setModelPage(Math.max(1, currentPage - 1))}
								>
									<ChevronLeft size={11} />
								</button>
								<span>
									{currentPage} / {pageCount}
								</span>
								<button
									type="button"
									aria-label="下一页"
									disabled={currentPage >= pageCount}
									onClick={() => setModelPage(Math.min(pageCount, currentPage + 1))}
								>
									<ChevronRight size={11} />
								</button>
							</span>
						) : null}
					</div>
					{providerModels.length ? (
						<div className="provider-dialog__model-list">
							{providerModels.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((model) => (
								<div className="provider-dialog__model" key={model.id}>
									<span>{model.name}</span>
									<span className="mono">{model.id}</span>
								</div>
							))}
						</div>
					) : (
						<div className="provider-dialog__empty">接入后显示模型目录</div>
					)}
				</div>
			</div>
		</Modal>
	);
}

function CustomProviderDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
	const toast = useToast();
	const [id, setId] = useState("");
	const [name, setName] = useState("");
	const [baseUrl, setBaseUrl] = useState("");
	const [apiType, setApiType] = useState("openai-completions");
	const [modelsText, setModelsText] = useState("");
	const [error, setError] = useState("");
	const create = useMutation({
		mutationFn: () =>
			api("/providers/custom", {
				id: id.trim(),
				name: name.trim() || id.trim(),
				baseUrl: baseUrl.trim(),
				api: apiType,
				models: modelsText
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean)
					.map((line) => {
						const [modelId, modelName] = line.split("|").map((part) => part.trim());
						return {
							id: modelId,
							...(modelName ? { name: modelName } : {}),
							reasoning: false,
							input: ["text"] as const,
						};
					}),
			}),
		onSuccess: () => {
			toast.push("自定义供应商已添加");
			onAdded();
			onClose();
		},
		onError: (failure) => setError(errorMessage(failure)),
	});
	return (
		<Modal
			open
			onClose={onClose}
			title="新增自定义供应商"
			subtitle="接入本地或兼容 OpenAI／Anthropic 协议的模型服务。凭据使用环境变量 ALLWEAVE_MODEL_KEY。"
			width={560}
			footer={
				<>
					<Button variant="secondary" onClick={onClose}>
						取消
					</Button>
					<Button
						variant="primary"
						disabled={!id.trim() || !name.trim() || !baseUrl.trim() || !modelsText.trim()}
						onClick={() => {
							setError("");
							create.mutate();
						}}
					>
						添加
					</Button>
				</>
			}
		>
			<div className="form-grid">
				<Field label="ID" hint="小写字母开头，可包含数字和连字符。">
					<TextInput value={id} onChange={(event) => setId(event.target.value)} placeholder="local-openai" />
				</Field>
				<Field label="显示名称">
					<TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="本地模型" />
				</Field>
			</div>
			<Field label="Base URL">
				<TextInput
					value={baseUrl}
					onChange={(event) => setBaseUrl(event.target.value)}
					placeholder="http://127.0.0.1:11434/v1"
					spellCheck={false}
				/>
			</Field>
			<Field label="协议">
				<select className="field" value={apiType} onChange={(event) => setApiType(event.target.value)}>
					<option value="openai-completions">openai-completions</option>
					<option value="openai-responses">openai-responses</option>
					<option value="anthropic-messages">anthropic-messages</option>
					<option value="google-generative-ai">google-generative-ai</option>
					<option value="allweave-messages">allweave-messages</option>
				</select>
			</Field>
			<Field label="模型列表" hint="每行一个模型：id 或 id | 显示名称。最多 100 项。">
				<textarea
					className="textarea"
					rows={4}
					value={modelsText}
					onChange={(event) => setModelsText(event.target.value)}
					placeholder={"qwen2.5-coder | Qwen 2.5 Coder\nllama-3.3-70b"}
				/>
			</Field>
			{error ? <div className="form-error">{error}</div> : null}
		</Modal>
	);
}

function ModelsSection({
	providers,
	models,
	onRefresh,
}: {
	providers: ProviderOption[];
	models: ModelOption[];
	onRefresh: () => void;
}) {
	const toast = useToast();
	const preferences = useAppStore((state) => state.preferences);
	const setPreferences = useAppStore((state) => state.setPreferences);
	const available = models.filter((model) => model.available);
	const fallbackModel = available[0];
	const [model, setModel] = useState<DefaultModelPreference | undefined>(
		preferences.defaultModel ??
			(fallbackModel
				? { provider: fallbackModel.provider, id: fallbackModel.id, name: fallbackModel.name }
				: undefined),
	);
	const [thinking, setThinking] = useState<ThinkingLevel>(preferences.defaultThinkingLevel);
	const [access, setAccess] = useState<AccessMode>(preferences.defaultAccessMode);
	const [modelOpen, setModelOpen] = useState(false);
	const [thinkingOpen, setThinkingOpen] = useState(false);
	const [accessOpen, setAccessOpen] = useState(false);
	const [manage, setManage] = useState<ProviderOption>();
	const [customOpen, setCustomOpen] = useState(false);

	const modelRef = useRef<HTMLButtonElement>(null);
	const thinkingRef = useRef<HTMLButtonElement>(null);
	const accessRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!model && fallbackModel) {
			setModel({ provider: fallbackModel.provider, id: fallbackModel.id, name: fallbackModel.name });
		}
	}, [fallbackModel, model]);

	const currentModel = models.find((entry) => entry.provider === model?.provider && entry.id === model?.id);
	const thinkingLabel = THINKING_LEVELS.find((level) => level.value === thinking)?.label ?? thinking;
	const accessLabel = ACCESS_MODES.find((mode) => mode.value === access)?.label ?? access;

	return (
		<SettingsPage
			title="模型与供应商"
			description="选择默认模型与思考等级，管理本机可用的模型供应商凭据"
			action={
				<button
					type="button"
					className="link"
					onClick={() => {
						setModel(
							fallbackModel
								? { provider: fallbackModel.provider, id: fallbackModel.id, name: fallbackModel.name }
								: undefined,
						);
						setThinking("medium");
						setAccess("auto");
					}}
				>
					恢复默认
				</button>
			}
		>
			<div className="settings-columns">
				<div className="settings-main">
					<div className="model-summary-card">
						<div className="model-summary">
							<div className="model-summary__glyph">
								<Cpu size={18} />
							</div>
							<div className="model-summary__body">
								<div className="model-summary__name">{model?.name ?? "未选择默认模型"}</div>
								<div className="model-summary__meta">
									{currentModel ? (
										<>
											<span>{currentModel.provider}</span>
											<span className="dot-sep">·</span>
											<span>{thinkingLabel} 推理</span>
											{currentModel.image ? (
												<>
													<span className="dot-sep">·</span>
													<span>支持图像输入</span>
												</>
											) : null}
											{currentModel.reasoning ? null : (
												<>
													<span className="dot-sep">·</span>
													<span>非推理模型</span>
												</>
											)}
										</>
									) : (
										"接入供应商后即可选择模型"
									)}
								</div>
							</div>
							<button
								ref={modelRef}
								type="button"
								className="btn btn--secondary"
								onClick={() => setModelOpen((open) => !open)}
							>
								更换模型
							</button>
						</div>
						<div className="divider" />
						<div className="param-row">
							<span className="param-row__label">默认思考等级</span>
							<button
								ref={thinkingRef}
								type="button"
								className="param-select"
								onClick={() => setThinkingOpen((open) => !open)}
							>
								<span className="mono">{thinking}</span>
								<ChevronDown size={11} />
							</button>
						</div>
						<div className="param-row">
							<span className="param-row__label">新会话的默认权限</span>
							<button
								ref={accessRef}
								type="button"
								className="param-select"
								onClick={() => setAccessOpen((open) => !open)}
							>
								<ShieldCheck size={11} />
								<span>{accessLabel}</span>
								<ChevronDown size={11} />
							</button>
						</div>
					</div>

					<div className="section-head">
						<div className="section-head__title">
							<span>供应商</span>
							<span className="section-head__count">{providers.length}</span>
						</div>
						<Button variant="primary" size="sm" onClick={() => setCustomOpen(true)}>
							<Plus size={12} />
							新增自定义供应商
						</Button>
					</div>
					<div className="provider-table">
						{providers.length === 0 ? (
							<div className="provider-empty">还没有可用的供应商配置</div>
						) : (
							providers.map((provider, index) => {
								const example = models.find((entry) => entry.provider === provider.id);
								return (
									<div key={provider.id}>
										{index > 0 ? <div className="provider-divider" /> : null}
										<div className="provider-row">
											<div className="provider-row__body">
												<div className="provider-row__name">{provider.name}</div>
												<div className="provider-row__meta">
													<span>{provider.modelCount} 个模型</span>
													<span className="dot-sep">·</span>
													<span className="mono">
														{provider.authSource ?? provider.apiKey?.name ?? "oauth"}
													</span>
													{example ? (
														<>
															<span className="dot-sep">·</span>
															<span className="mono">{example.id}</span>
														</>
													) : null}
												</div>
											</div>
											<div className="provider-row__actions">
												<span
													className={`provider-status ${provider.configured ? "provider-status--on" : ""}`}
												>
													{provider.configured ? "已配置" : "未登录"}
												</span>
												<button type="button" className="link" onClick={() => setManage(provider)}>
													管理
												</button>
											</div>
										</div>
									</div>
								);
							})
						)}
					</div>

					<div className="settings-save">
						<Button
							variant="primary"
							onClick={() => {
								setPreferences({
									defaultModel: model,
									defaultThinkingLevel: thinking,
									defaultAccessMode: access,
								});
								toast.push("已保存默认模型设置");
							}}
						>
							保存更改
						</Button>
						<Button
							variant="quiet"
							onClick={() => {
								setModel(
									preferences.defaultModel ??
										(fallbackModel
											? { provider: fallbackModel.provider, id: fallbackModel.id, name: fallbackModel.name }
											: undefined),
								);
								setThinking(preferences.defaultThinkingLevel);
								setAccess(preferences.defaultAccessMode);
							}}
						>
							取消
						</Button>
						<span className="settings-save__hint">修改立即作用于新会话，运行中的会话保持原设置</span>
					</div>
				</div>

				<aside className="settings-side">
					<div className="info-card">
						<div className="info-card__title">凭据只保存在本机</div>
						<div className="info-card__text">
							供应商凭据写入本机配置目录，不随会话上传。会话与界面只读取模型名、上下文长度与用量。
						</div>
					</div>
					<div className="info-card">
						<div className="info-card__title">自定义供应商</div>
						<div className="info-card__text">
							填 baseUrl 与协议即可接入本地模型；协议需与供应商实际接口一致，模型列表最多 100 项。
						</div>
					</div>
					<div className="info-card">
						<div className="info-card__title">切换只影响后续回合</div>
						<div className="info-card__text">
							更换默认模型不会重写对话历史；已在运行的会话沿用启动时的模型，直到手动切换。
						</div>
					</div>
				</aside>
			</div>

			<Popover open={modelOpen} onClose={() => setModelOpen(false)} anchor={modelRef} width={360} align="end">
				<div className="pop__head">
					<span>选择默认模型</span>
					<span>{available.length} 个可用</span>
				</div>
				<ModelPicker
					models={available}
					current={model ? { provider: model.provider, id: model.id } : undefined}
					onSelect={(entry) => {
						setModel({ provider: entry.provider, id: entry.id, name: entry.name });
						setModelOpen(false);
					}}
				/>
			</Popover>

			<Popover
				open={thinkingOpen}
				onClose={() => setThinkingOpen(false)}
				anchor={thinkingRef}
				width={220}
				align="end"
			>
				<div className="pop__head">
					<span>默认思考等级</span>
				</div>
				{THINKING_LEVELS.map((level) => (
					<button
						key={level.value}
						type="button"
						className={`pop__item ${thinking === level.value ? "pop__item--active" : ""}`}
						onClick={() => {
							setThinking(level.value);
							setThinkingOpen(false);
						}}
					>
						<span>{level.label}</span>
						<span className="pop__item-end">{level.value}</span>
					</button>
				))}
			</Popover>

			<Popover open={accessOpen} onClose={() => setAccessOpen(false)} anchor={accessRef} width={320} align="end">
				<div className="pop__head">
					<span>新会话的默认权限</span>
				</div>
				{ACCESS_MODES.map((mode) => (
					<button
						key={mode.value}
						type="button"
						className={`pop__item ${access === mode.value ? "pop__item--active" : ""}`}
						onClick={() => {
							setAccess(mode.value);
							setAccessOpen(false);
						}}
					>
						<span style={{ minWidth: 0 }}>
							<span className="pop__item-title">{mode.label}</span>
							<span className="pop__item-sub">· {mode.hint}</span>
						</span>
						{access === mode.value ? (
							<Check size={13} style={{ marginLeft: "auto", color: "var(--blue)" }} />
						) : null}
					</button>
				))}
			</Popover>

			{manage ? (
				<ProviderDialog
					provider={manage}
					models={models}
					onClose={() => setManage(undefined)}
					onChanged={onRefresh}
				/>
			) : null}
			{customOpen ? <CustomProviderDialog onClose={() => setCustomOpen(false)} onAdded={onRefresh} /> : null}
		</SettingsPage>
	);
}

/* ------------------------------------------------------------------ */
/* Other sections                                                      */
/* ------------------------------------------------------------------ */

interface RemoteStatusView {
	enabled: boolean;
	host: string;
	port: number;
	username: string;
	urls: string[];
	publicUrl?: string;
	password?: string;
	tunnel: TunnelView;
}

interface TunnelView {
	enabled: boolean;
	state: "disabled" | "starting" | "online" | "error";
	url?: string;
	message?: string;
}

interface PairingView {
	code: string;
	expiresAt: string;
	link: string;
	username: string;
	password?: string;
}

function RemoteSection() {
	const toast = useToast();
	const client = useQueryClient();
	const status = useQuery({
		queryKey: ["remote-status"],
		queryFn: () => api<RemoteStatusView>("/remote/status"),
		refetchInterval: (query) => (query.state.data?.tunnel.state === "starting" ? 2_000 : false),
	});
	const [pairing, setPairing] = useState<PairingView>();
	const [qr, setQr] = useState<string>();
	const pair = useMutation({
		mutationFn: () => api<PairingView>("/remote/pair", {}),
		onSuccess: async (value) => {
			setPairing(value);
			setQr(await QRCode.toDataURL(value.link, { margin: 1, width: 240, errorCorrectionLevel: "M" }));
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const tunnel = useMutation({
		mutationFn: (enabled: boolean) => api<TunnelView>("/remote/tunnel", { enabled }),
		onSuccess: (value) => {
			toast.push(value.enabled ? "正在建立互联网隧道…" : "已关闭互联网访问");
			void status.refetch();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const data = status.data;
	const tunnelView = data?.tunnel;
	const online = Boolean(tunnelView?.url) || Boolean(data?.enabled);
	return (
		<SettingsPage title="手机访问" description="用局域网或 OpenTunnel 互联网隧道连接手机和其他电脑">
			<div className="settings-columns settings-columns--single">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">互联网访问（OpenTunnel）</div>
						<div className="kv">
							<span className="kv__k">状态</span>
							<span className="kv__v">
								{tunnelView?.state === "online"
									? "已连接"
									: tunnelView?.state === "starting"
										? "正在建立隧道…"
										: tunnelView?.state === "error"
											? `连接失败${tunnelView.message ? `：${tunnelView.message}` : ""}`
											: "未启用"}
							</span>
						</div>
						{tunnelView?.url ? (
							<div className="kv">
								<span className="kv__k">公网地址</span>
								<span className="kv__v mono">{tunnelView.url}</span>
							</div>
						) : null}
						<div className="settings-card__hint">
							和 OpenCode 一样通过 OpenTunnel 中继暴露本机服务，不需要 Tailscale、虚拟局域网或路由器端口映射。TLS
							在主机本地终结，中继看不到明文；访问仍需要密码或一次性配对链接。
						</div>
						<div className="settings-save">
							<Button
								variant={tunnelView?.enabled ? "secondary" : "primary"}
								onClick={() => {
									if (tunnelView?.enabled) {
										tunnel.mutate(false);
										return;
									}
									if (
										window.confirm(
											"这会把本机 Build 服务暴露到互联网。流量经 OpenTunnel 中继，但 TLS 在本地终结，访问需要密码。继续？",
										)
									) {
										tunnel.mutate(true);
									}
								}}
								disabled={tunnel.isPending || tunnelView?.state === "starting"}
							>
								{tunnel.isPending ? "处理中…" : tunnelView?.enabled ? "关闭互联网访问" : "开启互联网访问"}
							</Button>
							<span className="settings-save__hint">设置会保存，重启后自动重连</span>
						</div>
					</div>
					<div className="settings-card">
						<div className="settings-card__title">本机访问</div>
						<div className="kv">
							<span className="kv__k">监听</span>
							<span className="kv__v mono">{data ? `${data.host}:${data.port}` : "—"}</span>
						</div>
						<div className="kv">
							<span className="kv__k">账号</span>
							<span className="kv__v mono">{data?.username ?? "allweave"}</span>
						</div>
						{data?.password ? (
							<div className="kv">
								<span className="kv__k">密码</span>
								<span className="kv__v mono">{data.password}</span>
							</div>
						) : null}
						<div className="settings-card__hint">
							局域网直连需要 ALLWEAVE_REMOTE=1 和 ALLWEAVE_HOST=0.0.0.0；不需要时可只用上面的隧道。
						</div>
						{data?.urls.filter((url) => !url.includes("opentunnel") && !url.includes("127.0.0.1")).length ? (
							<div className="kv">
								<span className="kv__k">局域网地址</span>
								<span className="kv__v mono">
									{data.urls
										.filter((url) => !url.includes("opentunnel") && !url.includes("127.0.0.1"))
										.join("  ")}
								</span>
							</div>
						) : null}
					</div>
					{online ? (
						<div className="settings-card">
							<div className="settings-card__title">配对</div>
							<div className="settings-save">
								<Button variant="primary" onClick={() => pair.mutate()} disabled={pair.isPending}>
									{pair.isPending ? "生成中…" : "生成配对链接与二维码"}
								</Button>
								<span className="settings-save__hint">链接 5 分钟内有效，只能使用一次</span>
							</div>
							{pairing ? (
								<div style={{ display: "grid", gap: 12, marginTop: 12 }}>
									{qr ? (
										<img
											src={qr}
											width={240}
											height={240}
											alt="手机配对二维码"
											style={{ borderRadius: 12, background: "#fff", padding: 8 }}
										/>
									) : null}
									<div className="kv">
										<span className="kv__k">身份码</span>
										<span className="kv__v mono">{pairing.code}</span>
									</div>
									<div className="mono" style={{ wordBreak: "break-all" }}>
										{pairing.link}
									</div>
									<div className="settings-card__hint">
										链接在 {new Date(pairing.expiresAt).toLocaleTimeString()} 前有效。配对成功后设备获得 30
										天会话；过期后重新生成即可。
									</div>
									<Button
										onClick={() => {
											void navigator.clipboard
												.writeText(pairing.link)
												.then(() => toast.push("配对链接已复制"))
												.catch(() => toast.push("复制失败，请手动选择链接", "error"));
										}}
									>
										复制链接
									</Button>
								</div>
							) : null}
						</div>
					) : (
						<div className="settings-card">
							<div className="settings-card__hint">
								先开启互联网访问，或按上面的局域网方式启动服务，然后生成一次性配对链接。
							</div>
						</div>
					)}
					<div className="settings-save">
						<Button onClick={() => void client.invalidateQueries({ queryKey: ["remote-status"] })}>
							刷新状态
						</Button>
						<span className="settings-save__hint">远程访问默认关闭</span>
					</div>
				</div>
			</div>
		</SettingsPage>
	);
}

function RemoteConnectSection() {
	const toast = useToast();
	const [address, setAddress] = useState("");
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);
	const connect = async () => {
		if (!address.trim() || !code.trim()) {
			toast.push("请输入访问地址和身份码", "error");
			return;
		}
		setBusy(true);
		try {
			const target = new URL(address.trim());
			if (target.protocol !== "http:" && target.protocol !== "https:")
				throw new Error("地址必须以 http:// 或 https:// 开头");
			target.pathname = target.pathname.replace(/\/+$/u, "");
			const link = `${target.origin}${target.pathname}/auth/connect/${encodeURIComponent(code.trim())}`;
			if (window.allweaveDesktop) {
				await window.allweaveDesktop.connectRemote({ url: address.trim(), code: code.trim() });
			} else {
				window.open(link, "_blank", "noopener,noreferrer");
			}
			toast.push("已发起远程连接");
		} catch (error) {
			toast.push(errorMessage(error), "error");
		} finally {
			setBusy(false);
		}
	};
	return (
		<SettingsPage title="连接远程主机" description="使用另一台 Windows/Linux 主机的访问地址和身份码打开远程工作台">
			<div className="settings-columns settings-columns--single">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">另一台主机</div>
						<div className="settings-card__hint">
							在主机上启用“手机访问”，生成配对链接；把其中的访问地址和身份码填到这里。身份码五分钟内有效，配对成功后会话保留
							30 天。
						</div>
						<Field label="访问地址">
							<TextInput
								value={address}
								onChange={(event) => setAddress(event.target.value)}
								placeholder="http://192.168.1.10:8787"
							/>
						</Field>
						<Field label="身份码">
							<TextInput
								value={code}
								onChange={(event) => setCode(event.target.value)}
								placeholder="配对链接中的一次性代码"
							/>
						</Field>
						<div className="settings-save">
							<Button variant="primary" onClick={() => void connect()} disabled={busy}>
								{busy ? "连接中…" : "连接远程主机"}
							</Button>
							<span className="settings-save__hint">桌面端会打开独立窗口；浏览器会打开新标签页</span>
						</div>
					</div>
					<div className="settings-card">
						<div className="settings-card__hint">
							Windows/Linux 既能作为主机，也能作为客户端连接另一台主机；Android 使用二维码扫描完成同样流程。
						</div>
					</div>
				</div>
			</div>
		</SettingsPage>
	);
}

function GeneralSection({
	kernelVersion,
	dataDirectory,
	onClose,
}: {
	kernelVersion?: string;
	dataDirectory?: string;
	onClose: () => void;
}) {
	const preferences = useAppStore((state) => state.preferences);
	const setPreferences = useAppStore((state) => state.setPreferences);
	return (
		<SettingsPage title="通用" description="本机工作台的基础信息与默认行为">
			<div className="settings-columns settings-columns--single">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__row">
							<div>
								<div className="settings-card__label">在顶栏显示本月费用</div>
								<div className="settings-card__hint">费用来自各会话运行的 token 用量汇总，仅本机可见。</div>
							</div>
							<Checkbox
								checked={preferences.showUsageInTopBar}
								onChange={(checked) => setPreferences({ showUsageInTopBar: checked })}
							/>
						</div>
						<div className="divider" />
						<div className="settings-card__row">
							<div>
								<div className="settings-card__label">默认权限</div>
								<div className="settings-card__hint">新会话创建时应用，可在输入框权限菜单中临时切换。</div>
							</div>
							<span className="mono">{preferences.defaultAccessMode}</span>
						</div>
						<div className="divider" />
						<div className="settings-card__row">
							<div>
								<div className="settings-card__label">默认思考等级</div>
								<div className="settings-card__hint">推理模型请求时使用的思考预算档位。</div>
							</div>
							<span className="mono">{preferences.defaultThinkingLevel}</span>
						</div>
					</div>
					<div className="settings-card">
						<div className="settings-card__title">本机信息</div>
						<div className="kv">
							<span className="kv__k">内核</span>
							<span className="kv__v mono">{kernelVersion ?? "—"}</span>
						</div>
						<div className="kv">
							<span className="kv__k">数据目录</span>
							<span className="kv__v mono">{dataDirectory ?? "—"}</span>
						</div>
						<div className="kv">
							<span className="kv__k">运行模式</span>
							<span className="kv__v">本地单用户 · 进程内内核</span>
						</div>
						<div className="kv">
							<span className="kv__k">安全边界</span>
							<span className="kv__v">已授权文件 API；命令以宿主权限运行</span>
						</div>
					</div>
					<div className="settings-save">
						<Button variant="primary" onClick={onClose}>
							返回工作台
						</Button>
						<span className="settings-save__hint">偏好修改即时保存</span>
					</div>
				</div>
			</div>
		</SettingsPage>
	);
}

function PermissionsSection() {
	const preferences = useAppStore((state) => state.preferences);
	const setPreferences = useAppStore((state) => state.setPreferences);
	return (
		<SettingsPage title="权限与审批" description="为每个新会话设置默认的权限边界与审批策略">
			<div className="settings-columns settings-columns--single">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">默认权限模式</div>
						{ACCESS_MODES.map((mode) => (
							<div key={mode.value} className="permission-option">
								<Radio
									name="default-access"
									checked={preferences.defaultAccessMode === mode.value}
									onChange={() => setPreferences({ defaultAccessMode: mode.value })}
								>
									<span className="permission-option__body">
										<span className="permission-option__label">{mode.label}</span>
										<span className="permission-option__hint">{mode.hint}</span>
									</span>
								</Radio>
							</div>
						))}
					</div>
					<div className="settings-card">
						<div className="settings-card__title">审批原则</div>
						<div className="settings-card__text">
							所有命令、文件写入与自定义工具默认需要确认。读操作自动放行；执行命令前展示完整命令与工作目录。拒绝后模型会收到明确的拒绝结果，不会自行重试。
						</div>
					</div>
				</div>
			</div>
		</SettingsPage>
	);
}

function SkillsSection({ sessionId }: { sessionId: string }) {
	const resources = useQuery({
		queryKey: ["skills", sessionId],
		enabled: Boolean(sessionId),
		queryFn: () => api<Resources>(`/skills?sessionId=${sessionId}`),
	});
	if (!sessionId) {
		return (
			<SettingsPage title="技能与插件" description="查看当前会话可加载的技能、扩展与诊断信息">
				<div className="settings-empty">先选择一个会话，技能按会话所属工作区加载。</div>
			</SettingsPage>
		);
	}
	return (
		<SettingsPage title="技能与插件" description="查看当前会话可加载的技能、扩展与诊断信息">
			<div className="settings-columns settings-columns--single">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">技能（{resources.data?.skills.length ?? 0}）</div>
						{resources.isLoading ? (
							<div className="settings-loading">
								<Spinner /> 正在加载技能…
							</div>
						) : resources.isError ? (
							<div className="form-error">{errorMessage(resources.error)}</div>
						) : (resources.data?.skills ?? []).length === 0 ? (
							<div className="settings-empty">当前工作区没有可加载的技能。</div>
						) : (
							(resources.data?.skills ?? []).map((skill) => (
								<div className="skill-row" key={skill.name}>
									<Sparkles size={14} />
									<div>
										<div className="skill-row__name">{skill.name}</div>
										<div className="skill-row__desc">{skill.description}</div>
									</div>
									<span className="skill-row__path mono">{skill.filePath}</span>
								</div>
							))
						)}
					</div>
					<div className="settings-card">
						<div className="settings-card__title">扩展与诊断</div>
						<div className="kv">
							<span className="kv__k">扩展</span>
							<span className="kv__v">{resources.data?.extensions.length ?? 0} 个</span>
						</div>
						{(resources.data?.diagnostics ?? []).length === 0 ? (
							<div className="settings-card__text">没有诊断信息。</div>
						) : (
							(resources.data?.diagnostics ?? []).map((diagnostic) => (
								<div className="diagnostic-row" key={diagnostic}>
									<Terminal size={11} />
									<span>{diagnostic}</span>
								</div>
							))
						)}
					</div>
				</div>
			</div>
		</SettingsPage>
	);
}

function McpSection({ workspaceId }: { workspaceId: string }) {
	const client = useQueryClient();
	const toast = useToast();
	const [host, setHost] = useState("");
	const hosts = useQuery({
		queryKey: ["browser-hosts"],
		queryFn: () => api<{ allowed: string[] }>("/browser-hosts"),
	});
	const mcp = useQuery({
		queryKey: ["mcp", workspaceId],
		enabled: Boolean(workspaceId),
		queryFn: () => api<McpTrustStatus>(`/mcp/project?workspaceId=${workspaceId}`),
	});
	const headless = useQuery({
		queryKey: ["headless"],
		queryFn: () => api<{ available: boolean; engine?: "lightpanda" | "edge"; path?: string }>("/browser/headless"),
	});
	const addHost = useMutation({
		mutationFn: () => api("/browser-hosts", { host: host.trim() }),
		onSuccess: async () => {
			setHost("");
			await client.invalidateQueries({ queryKey: ["browser-hosts"] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const removeHost = useMutation({
		mutationFn: (value: string) => api(`/browser-hosts?host=${encodeURIComponent(value)}`, undefined, "DELETE"),
		onSuccess: () => void client.invalidateQueries({ queryKey: ["browser-hosts"] }),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const trust = useMutation({
		mutationFn: (value: boolean) =>
			value
				? api("/mcp/project/trust", { workspaceId })
				: api(`/mcp/project/trust?workspaceId=${workspaceId}`, undefined, "DELETE"),
		onSuccess: () => void mcp.refetch(),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const addBrowserUse = useMutation({
		mutationFn: () => api<{ added: boolean; server: string }>("/mcp/presets/browser-use", {}),
		onSuccess: (result) =>
			toast.push(
				result.added ? "Browser Use 已写入全局 mcp.json，新会话生效" : "全局 mcp.json 已有 Browser Use 配置",
			),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	return (
		<SettingsPage title="MCP 与浏览器" description="管理项目级 MCP 信任、可选浏览器部件与允许域名">
			<div className="settings-columns">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">推荐：Browser Use</div>
						<div className="settings-card__hint">
							可选 MCP 预设：browser-use 1.0.12，通过 uvx 启动，需要本机安装 uv。首次使用可运行 browser-use auth
							login 或设置 BROWSER_USE_API_KEY。写入全局 agent 的 mcp.json，新会话生效。
						</div>
						<div className="settings-save">
							<Button
								variant="primary"
								onClick={() => addBrowserUse.mutate()}
								disabled={addBrowserUse.isPending}
							>
								{addBrowserUse.isPending ? "写入中…" : "添加 Browser Use"}
							</Button>
							<span className="settings-save__hint">不会覆盖已有同名配置</span>
						</div>
					</div>
					<div className="settings-card">
						<div className="settings-card__title">内置无头浏览器</div>
						{headless.isLoading ? (
							<div className="settings-loading">
								<Spinner /> 正在检测…
							</div>
						) : headless.isError ? (
							<div className="settings-empty">{errorMessage(headless.error)}</div>
						) : headless.data?.engine === "lightpanda" ? (
							<>
								<div className="settings-card__hint">
									内置 Lightpanda，注册只读工具 web_fetch，把公开网页转成 Markdown。AGPL-3.0，随安装包分发，
									源码对应 tools/lightpanda/checksums.json 记录的 tag；仍受浏览器域名策略约束。
								</div>
								<div className="settings-card__hint mono">{headless.data.path}</div>
							</>
						) : headless.data?.engine === "edge" ? (
							<div className="settings-card__hint">
								当前平台没有原生 Lightpanda，使用系统 Edge/Chrome 无头模式，注册只读工具
								web_fetch。仍受浏览器域名策略约束。
							</div>
						) : (
							<div className="settings-card__hint">
								当前平台没有可用的无头引擎。设置 ALLWEAVE_HEADLESS=off 可显式关闭。
							</div>
						)}
					</div>
					<div className="settings-card">
						<div className="settings-card__title">项目级 MCP</div>
						{mcp.isLoading ? (
							<div className="settings-loading">
								<Spinner /> 正在读取配置…
							</div>
						) : mcp.isError ? (
							<div className="settings-empty">{errorMessage(mcp.error)}</div>
						) : (
							<>
								<div className="settings-card__row">
									<div>
										<div className="settings-card__label">
											{mcp.data?.configured ? "检测到项目级 MCP 配置" : "没有项目级 MCP 配置"}
										</div>
										<div className="settings-card__hint mono">{mcp.data?.path}</div>
									</div>
									{mcp.data?.configured ? (
										<Button
											variant={mcp.data.trusted ? "secondary" : "primary"}
											size="sm"
											onClick={() => trust.mutate(!mcp.data?.trusted)}
											disabled={trust.isPending}
										>
											{mcp.data.trusted ? "撤销信任" : "信任此配置"}
										</Button>
									) : null}
								</div>
								{mcp.data?.servers.length ? (
									<div className="mcp-servers">
										{mcp.data.servers.map((server) => (
											<div className="mcp-server" key={server.name}>
												<span className="mcp-server__name">{server.name}</span>
												<span className="mono">{server.transport}</span>
												<span className="mcp-server__target mono">{server.target}</span>
											</div>
										))}
									</div>
								) : null}
								{(mcp.data?.diagnostics ?? []).map((diagnostic) => (
									<div className="diagnostic-row" key={diagnostic}>
										<Info size={11} />
										<span>{diagnostic}</span>
									</div>
								))}
							</>
						)}
					</div>
					<div className="settings-card">
						<div className="settings-card__title">世界浏览器允许的域名</div>
						<div className="host-list">
							{(hosts.data?.allowed ?? []).length === 0 ? (
								<div className="settings-empty">尚未允许任何域名。</div>
							) : (
								(hosts.data?.allowed ?? []).map((entry) => (
									<div className="host-row" key={entry}>
										<Globe size={12} />
										<span className="mono">{entry}</span>
										<button
											type="button"
											className="icon-btn icon-btn--sm"
											aria-label={`移除 ${entry}`}
											onClick={() => removeHost.mutate(entry)}
										>
											<X size={11} />
										</button>
									</div>
								))
							)}
						</div>
						<div className="host-add">
							<input
								className="field"
								value={host}
								onChange={(event) => setHost(event.target.value)}
								placeholder="example.com"
								spellCheck={false}
								onKeyDown={(event) => {
									if (event.key === "Enter" && host.trim()) addHost.mutate();
								}}
							/>
							<Button variant="secondary" disabled={!host.trim()} onClick={() => addHost.mutate()}>
								允许
							</Button>
						</div>
					</div>
				</div>
				<aside className="settings-side">
					<div className="info-card">
						<div className="info-card__title">MCP 信任</div>
						<div className="info-card__text">
							项目级 MCP 配置可能启动本机命令。信任记录绑定配置哈希，配置变化后需要重新确认。
						</div>
					</div>
					<div className="info-card">
						<div className="info-card__title">浏览器边界</div>
						<div className="info-card__text">
							仅允许列表中的域名被 Build 访问；登录态保存在本机浏览器，不会随会话上传。
						</div>
					</div>
				</aside>
			</div>
		</SettingsPage>
	);
}

function StorageSection({ storage, onRefresh }: { storage: StorageSummary | undefined; onRefresh: () => void }) {
	const client = useQueryClient();
	const toast = useToast();
	const backups = useQuery({
		queryKey: ["storage-backups"],
		queryFn: () => api<{ backups: BackupEntry[] }>("/storage/backups"),
	});
	const compact = useMutation({
		mutationFn: () => api("/storage/compact", {}),
		onSuccess: () => {
			toast.push("已压缩存储");
			onRefresh();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const backup = useMutation({
		mutationFn: () => api("/storage/backups", {}),
		onSuccess: () => {
			toast.push("已创建备份");
			void client.invalidateQueries({ queryKey: ["storage-backups"] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	return (
		<SettingsPage
			title="存储与备份"
			description="查看本机会话数据占用，压缩或导出可迁移的备份"
			action={
				<Button variant="secondary" size="sm" onClick={onRefresh}>
					<RefreshCw size={11} /> 刷新
				</Button>
			}
		>
			<div className="settings-columns">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">占用</div>
						{storage ? (
							<>
								<div className="storage-total">
									<span>{formatBytes(storage.totalBytes)}</span>
									<span>
										磁盘{" "}
										{storage.disk
											? `${formatBytes(storage.disk.freeBytes)} 可用 / ${formatBytes(storage.disk.totalBytes)}`
											: "未知"}
									</span>
								</div>
								{(storage.categories ?? []).map((category) => (
									<div className="storage-category" key={category.id}>
										<span>{category.label}</span>
										<span className="mono">{category.files} 个文件</span>
										<span className="mono">{formatBytes(category.bytes)}</span>
									</div>
								))}
							</>
						) : (
							<div className="settings-loading">
								<Spinner /> 正在统计…
							</div>
						)}
					</div>
					<div className="settings-card">
						<div className="settings-card__title">会话文件</div>
						{(storage?.sessions ?? []).length === 0 ? (
							<div className="settings-empty">没有可统计的会话。</div>
						) : (
							(storage?.sessions ?? [])
								.slice()
								.sort((left, right) => right.bytes - left.bytes)
								.slice(0, 8)
								.map((session) => (
									<div className="storage-category" key={session.id}>
										<span className="truncate">{session.title}</span>
										<span className="mono">{formatDate(session.updatedAt)}</span>
										<span className="mono">{formatBytes(session.bytes)}</span>
									</div>
								))
						)}
					</div>
					<div className="settings-save">
						<Button variant="secondary" onClick={() => compact.mutate()} disabled={compact.isPending}>
							压缩存储
						</Button>
						<Button variant="primary" onClick={() => backup.mutate()} disabled={backup.isPending}>
							创建备份
						</Button>
					</div>
				</div>
				<aside className="settings-side">
					<div className="info-card">
						<div className="info-card__title">备份包含什么</div>
						<div className="info-card__text">
							备份包含会话转录、审批记录与本机配置，不包含工作区源码与供应商密钥明文。
						</div>
					</div>
					<div className="info-card">
						<div className="info-card__title">最近备份</div>
						{(backups.data?.backups ?? []).length === 0 ? (
							<div className="info-card__text">暂无备份。</div>
						) : (
							(backups.data?.backups ?? []).slice(0, 6).map((entry) => (
								<div className="backup-row" key={entry.name}>
									<Database size={11} />
									<span className="truncate">{entry.name}</span>
									<span className="mono">{entry.createdAt ? formatRelative(entry.createdAt) : ""}</span>
								</div>
							))
						)}
					</div>
				</aside>
			</div>
		</SettingsPage>
	);
}

function UsageSection({ usage }: { usage: UsageSummary | undefined }) {
	const rows = (usage ?? []).slice().sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
	const totals = useMemo(() => {
		let tokens = 0;
		let cost = 0;
		let runs = 0;
		for (const row of rows) {
			runs += row.runs.length;
			for (const run of row.runs) {
				tokens += run.tokens?.total ?? 0;
				cost += run.tokens?.cost ?? 0;
			}
		}
		return { tokens, cost, runs };
	}, [rows]);
	return (
		<SettingsPage title="用量与计费" description="按会话查看 token、缓存与模型费用">
			<div className="usage-summary">
				<div className="usage-stat">
					<span className="usage-stat__value">{formatCount(totals.tokens)}</span>
					<span className="usage-stat__label">tokens</span>
				</div>
				<div className="usage-stat">
					<span className="usage-stat__value">{formatCost(totals.cost)}</span>
					<span className="usage-stat__label">累计费用</span>
				</div>
				<div className="usage-stat">
					<span className="usage-stat__value">{totals.runs}</span>
					<span className="usage-stat__label">运行次数</span>
				</div>
			</div>
			<div className="settings-card usage-table">
				<div className="usage-row usage-row--head">
					<span>会话</span>
					<span>模型</span>
					<span>运行</span>
					<span>Tokens</span>
					<span>费用</span>
					<span>最近</span>
				</div>
				{rows.length === 0 ? (
					<div className="settings-empty">还没有用量记录。</div>
				) : (
					rows.map((row) => {
						const tokens = row.runs.reduce((sum, run) => sum + (run.tokens?.total ?? 0), 0);
						const cost = row.runs.reduce((sum, run) => sum + (run.tokens?.cost ?? 0), 0);
						return (
							<div className="usage-row" key={row.id}>
								<span className="truncate">{row.title}</span>
								<span className="mono truncate">{row.model?.name ?? "—"}</span>
								<span className="mono">{row.runs.length}</span>
								<span className="mono">{formatCount(tokens)}</span>
								<span className="mono">{formatCost(cost)}</span>
								<span className="mono">{formatRelative(row.updatedAt)}</span>
							</div>
						);
					})
				)}
			</div>
		</SettingsPage>
	);
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

interface UpdateStatus {
	currentVersion: string;
	configured: boolean;
	latestVersion?: string;
	available: boolean;
	downloadUrl?: string;
	notes?: string;
	message?: string;
	asset?: { name: string; size: number; url: string; digest?: string };
	downloaded?: { name: string; path: string; size: number; verified: boolean };
}

function UpdateSection() {
	const toast = useToast();
	const status = useQuery({
		queryKey: ["update"],
		queryFn: () => api<UpdateStatus>("/update"),
		staleTime: 60_000,
		refetchInterval: 24 * 60 * 60_000,
	});
	const check = useMutation({
		mutationFn: () => api<UpdateStatus>("/update?force=true"),
		onSuccess: (value) => {
			void status.refetch();
			toast.push(
				value.available ? `发现新版本 ${value.latestVersion ?? ""}` : (value.message ?? "当前已是最新版本"),
			);
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const download = useMutation({
		mutationFn: () => api<UpdateStatus>("/update/download", {}),
		onSuccess: (value) => {
			void status.refetch();
			toast.push(
				value.downloaded?.verified ? "安装包已下载并通过校验" : (value.message ?? "安装包已下载但校验失败"),
			);
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const open = useMutation({
		mutationFn: () => api<UpdateStatus>("/update/open", {}),
		onSuccess: () => toast.push("已用系统安装器打开安装包"),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const data = status.data;
	const busy = check.isPending || download.isPending || open.isPending;
	return (
		<SettingsPage title="更新" description="检查并下载适用于本机的安装包">
			<div className="settings-columns settings-columns--single">
				<div className="settings-main">
					<div className="settings-card">
						<div className="settings-card__title">版本</div>
						<div className="kv">
							<span className="kv__k">当前版本</span>
							<span className="kv__v mono">{data?.currentVersion ?? "—"}</span>
						</div>
						<div className="kv">
							<span className="kv__k">最新版本</span>
							<span className="kv__v mono">{data?.latestVersion ?? (status.isLoading ? "检查中…" : "—")}</span>
						</div>
						<div className="kv">
							<span className="kv__k">操作</span>
							<span className="kv__v">
								<Button variant="primary" onClick={() => check.mutate()} disabled={busy}>
									{check.isPending ? "检查中…" : "检查更新"}
								</Button>
							</span>
						</div>
						{data?.message ? <div className="settings-card__hint">{data.message}</div> : null}
						{data?.asset ? (
							<div className="settings-card__hint mono">
								{data.asset.name}
								{data.asset.size ? ` · ${(data.asset.size / 1024 / 1024).toFixed(1)} MB` : ""}
							</div>
						) : null}
					</div>
					{data?.available ? (
						<div className="settings-card">
							<div className="settings-card__title">下载与安装</div>
							<div className="settings-card__hint">
								直接下载当前平台对应的安装包（Windows exe、Linux deb/rpm），下载后使用系统安装器打开。
							</div>
							<div className="settings-save">
								<Button onClick={() => download.mutate()} disabled={busy || !data.asset}>
									{download.isPending ? "下载中…" : data.downloaded ? "重新下载" : "下载安装包"}
								</Button>
								{data.downloaded ? (
									<Button
										variant="primary"
										onClick={() => open.mutate()}
										disabled={busy || !data.downloaded.verified}
									>
										{open.isPending ? "打开中…" : "打开安装包"}
									</Button>
								) : null}
								<span className="settings-save__hint">
									{data.downloaded?.verified ? "SHA-256 校验通过" : "下载后自动校验 SHA-256"}
								</span>
							</div>
							{data.downloaded ? (
								<div className="settings-card__hint mono" style={{ wordBreak: "break-all" }}>
									{data.downloaded.path}
								</div>
							) : null}
							{data.notes ? (
								<pre
									className="mono"
									style={{ margin: 0, whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto" }}
								>
									{data.notes}
								</pre>
							) : null}
							{data.downloadUrl ? (
								<Button onClick={() => window.open(data.downloadUrl, "_blank", "noopener,noreferrer")}>
									打开发行页
								</Button>
							) : null}
						</div>
					) : null}
					<div className="settings-card">
						<div className="settings-card__hint">
							更新检查使用 GitHub Releases API，启动后自动检查并每 24
							小时刷新一次；默认不自动安装，需要用户确认。
						</div>
					</div>
				</div>
			</div>
		</SettingsPage>
	);
}

export function SettingsView({
	workspaceId,
	sessionId,
	sessions,
	storage,
	usage,
	onClose,
	onRefreshStorage,
	leftOpen,
}: {
	workspaceId: string;
	sessionId: string;
	sessions: SessionSummary[];
	storage: StorageSummary | undefined;
	usage: UsageSummary | undefined;
	onClose: () => void;
	onRefreshStorage: () => void;
	leftOpen: boolean;
}) {
	const client = useQueryClient();
	const rootRef = useRef<HTMLDivElement>(null);
	const containerWidth = useElementWidth(rootRef);
	const [navPref, setNavPref] = useStoredPaneWidth("settings.nav", 236);
	const minNav = 200;
	const maxNav = Math.max(minNav, Math.min(360, (containerWidth || 1200) - 480));
	const navWidth = clampPaneWidth(navPref, minNav, maxNav);
	const paneStyle = { "--left-w": leftOpen ? `${navWidth}px` : "0px" } as CSSProperties;
	const section = useAppStore((state) => state.settingsSection);
	const setSection = useAppStore((state) => state.setSettingsSection);
	const setPanel = useAppStore((state) => state.setPanel);
	const settings = useQuery({
		queryKey: ["settings"],
		queryFn: () => api<{ kernel: { version: string }; agentDirectory: string }>("/settings"),
		staleTime: 60_000,
	});
	const providers = useQuery({
		queryKey: ["providers"],
		queryFn: () => api<ProviderOption[]>("/providers"),
	});
	const models = useQuery({
		queryKey: ["models", "settings"],
		queryFn: () => api<ModelOption[]>("/models"),
	});
	const refreshProviders = () => {
		void client.invalidateQueries({ queryKey: ["providers"] });
		void client.invalidateQueries({ queryKey: ["models"] });
	};
	const meta = sectionTitle(section);
	const activeSession = sessions.find((entry) => entry.id === sessionId);

	return (
		<div
			ref={rootRef}
			className={`view-surface settings-view ${leftOpen ? "" : "is-left-collapsed"}`}
			style={paneStyle}
		>
			<aside className="settings-nav" aria-label="设置导航">
				<div className="settings-nav__head">
					<span>设置</span>
				</div>
				<nav className="settings-nav__list">
					{SECTIONS.map((item) => {
						const Icon = item.icon;
						return (
							<button
								key={item.id}
								type="button"
								className={`settings-nav__item ${section === item.id ? "settings-nav__item--active" : ""}`}
								onClick={() => setSection(item.id)}
							>
								<Icon size={14} />
								{item.label}
							</button>
						);
					})}
				</nav>
				<div className="settings-nav__foot">
					<span>Build · 本地工作台</span>
					<span className="mono">内核 {settings.data?.kernel.version ?? "—"}</span>
					<button type="button" className="link settings-nav__update" onClick={() => setSection("update")}>
						检查更新
					</button>
				</div>
			</aside>
			<section className="settings-content" aria-label={meta.title}>
				<div className="settings-content__bar">
					<span>设置</span>
					<div className="settings-content__bar-actions">
						<IconButton
							label={leftOpen ? "收起设置导航" : "展开设置导航"}
							size="sm"
							onClick={() => setPanel("settings", "left", !leftOpen)}
						>
							{leftOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
						</IconButton>
						<IconButton label="关闭设置" size="sm" onClick={onClose}>
							<X size={14} />
						</IconButton>
					</div>
				</div>
				{section === "models" ? (
					<ModelsSection
						providers={providers.data ?? []}
						models={models.data ?? []}
						onRefresh={refreshProviders}
					/>
				) : section === "general" ? (
					<GeneralSection
						kernelVersion={settings.data?.kernel.version}
						dataDirectory={settings.data?.agentDirectory}
						onClose={onClose}
					/>
				) : section === "permissions" ? (
					<PermissionsSection />
				) : section === "skills" ? (
					<SkillsSection sessionId={activeSession?.id ?? ""} />
				) : section === "marketplace" ? (
					<MarketplaceSection workspaceId={workspaceId} />
				) : section === "mcp" ? (
					<McpSection workspaceId={workspaceId} />
				) : section === "remote" ? (
					<RemoteSection />
				) : section === "connect" ? (
					<RemoteConnectSection />
				) : section === "update" ? (
					<UpdateSection />
				) : section === "storage" ? (
					<StorageSection storage={storage} onRefresh={onRefreshStorage} />
				) : (
					<UsageSection usage={usage} />
				)}
			</section>
			{leftOpen ? (
				<PaneResizer
					side="left"
					width={navWidth}
					min={minNav}
					max={maxNav}
					onResize={setNavPref}
					onReset={() => setNavPref(236)}
					label="调整设置导航宽度"
				/>
			) : null}
		</div>
	);
}
