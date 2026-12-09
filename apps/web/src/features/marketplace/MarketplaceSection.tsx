import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Package, RefreshCw, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import type {
	GithubSkillListing,
	MarketInstallation,
	MarketPreview,
	RegistryPage,
	RegistryServer,
} from "../../../../shared/src/marketplace.ts";
import { Button, Modal, Spinner, TextInput, useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { AppsPanel } from "./AppsPanel.tsx";
import { InstallDialog } from "./InstallDialog.tsx";
import "./marketplace.css";

function RegistryCard({
	server,
	onPreview,
	busy,
}: {
	server: RegistryServer;
	onPreview(name: string, version: string, target: string): void;
	busy: boolean;
}) {
	const targets = [
		...(server.packages ?? []).map((pkg, index) => ({
			value: `package:${index}`,
			label: `${pkg.registryType} · ${pkg.identifier} @ ${pkg.version}`,
			supported:
				pkg.registryType === "npm" &&
				pkg.transport.type === "stdio" &&
				(!pkg.runtimeHint || pkg.runtimeHint === "npx") &&
				!pkg.runtimeArguments?.length,
		})),
		...(server.remotes ?? []).map((remote, index) => ({
			value: `remote:${index}`,
			label: `${remote.type} · ${remote.url}`,
			supported: remote.type === "streamable-http",
		})),
	].filter((target) => target.supported);
	const [target, setTarget] = useState("");
	return (
		<article className="market-row">
			<div className="market-row__head">
				<Package size={16} />
				<strong>{server.title ?? server.name}</strong>
				<span className="mono">{server.version}</span>
			</div>
			<p>{server.description}</p>
			<div className="market-row__source">{server.name}</div>
			<div className="market-row__actions">
				{targets.length ? (
					<>
						<select
							className="field"
							aria-label={`${server.name} 安装方式`}
							value={target || targets[0].value}
							onChange={(event) => setTarget(event.target.value)}
						>
							{targets.map((entry) => (
								<option key={entry.value} value={entry.value}>
									{entry.label}
								</option>
							))}
						</select>
						<Button
							size="sm"
							disabled={busy}
							onClick={() => onPreview(server.name, server.version, target || targets[0].value)}
						>
							预览安装
						</Button>
					</>
				) : (
					<span className="settings-card__hint">此条目的运行方式暂不支持自动安装</span>
				)}
			</div>
		</article>
	);
}

export function MarketplaceSection({ workspaceId }: { workspaceId: string }) {
	const client = useQueryClient();
	const toast = useToast();
	const [tab, setTab] = useState<"registry" | "github" | "bundle" | "apps" | "installed">("registry");
	const [query, setQuery] = useState("");
	const [search, setSearch] = useState("");
	const [cursors, setCursors] = useState<string[]>([""]);
	const cursor = cursors.at(-1) ?? "";
	const [repository, setRepository] = useState("anthropics/skills");
	const [ref, setRef] = useState("");
	const [preview, setPreview] = useState<MarketPreview>();
	const [remove, setRemove] = useState<MarketInstallation>();
	const installed = useQuery({
		queryKey: ["marketplace", "installed"],
		queryFn: () => api<MarketInstallation[]>("/marketplace/installed"),
	});
	const registry = useQuery({
		queryKey: ["marketplace", "registry", search, cursor],
		enabled: tab === "registry",
		queryFn: () =>
			api<RegistryPage>(
				`/marketplace/registry?search=${encodeURIComponent(search)}&cursor=${encodeURIComponent(cursor)}`,
			),
		staleTime: 60_000,
		retry: false,
	});
	const previewRegistry = useMutation({
		mutationFn: (input: { name: string; version: string; target: string }) =>
			api<MarketPreview>("/marketplace/registry/preview", input),
		onSuccess: setPreview,
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const browse = useMutation({
		mutationFn: () =>
			api<GithubSkillListing>("/marketplace/github/browse", {
				repository,
				...(ref.trim() ? { ref: ref.trim() } : {}),
			}),
	});
	const previewGithub = useMutation({
		mutationFn: (path: string) =>
			api<MarketPreview>("/marketplace/github/preview", {
				repository: browse.data?.repository,
				ref: browse.data?.ref,
				commit: browse.data?.commit,
				path,
			}),
		onSuccess: setPreview,
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const upload = useMutation({
		mutationFn: async (file: File) => {
			if (file.size > 32 * 1024 * 1024) throw new Error("MCP Bundle 不能超过 32 MB");
			const response = await fetch("/api/marketplace/bundles/preview", {
				method: "POST",
				credentials: "same-origin",
				headers: { "Content-Type": "application/octet-stream" },
				body: file,
			});
			const result = await response.json();
			if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "上传失败");
			return result as MarketPreview;
		},
		onSuccess: setPreview,
	});
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["marketplace"] });
		void client.invalidateQueries({ queryKey: ["skills"] });
	};
	const change = useMutation({
		mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
			api(`/marketplace/installed/${id}`, { enabled }, "PATCH"),
		onSuccess: refresh,
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const uninstall = useMutation({
		mutationFn: (id: string) => api(`/marketplace/installed/${id}`, undefined, "DELETE"),
		onSuccess: () => {
			setRemove(undefined);
			refresh();
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const update = useMutation({
		mutationFn: (id: string) =>
			api<{ available: boolean; preview?: MarketPreview }>(`/marketplace/installed/${id}/update`, {}),
		onSuccess: (result) => (result.preview ? setPreview(result.preview) : toast.push("当前已是最新版本")),
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	return (
		<div className="settings-page">
			<header className="settings-page__head">
				<div>
					<h1>插件市场</h1>
					<p>发现和管理本机 MCP 服务、GitHub 技能与交互应用</p>
				</div>
				<Button size="sm" onClick={() => refresh()}>
					<RefreshCw size={12} />
					刷新
				</Button>
			</header>
			<div className="market-tabs" role="tablist" aria-label="插件来源">
				{(
					[
						["registry", "MCP Registry"],
						["github", "GitHub Skills"],
						["bundle", "本地 MCP Bundle"],
						["apps", "交互应用"],
						["installed", `已安装（${installed.data?.length ?? 0}）`],
					] as const
				).map(([id, label]) => (
					<button
						key={id}
						type="button"
						role="tab"
						aria-selected={tab === id}
						className={tab === id ? "market-tab is-active" : "market-tab"}
						onClick={() => setTab(id)}
					>
						{label}
					</button>
				))}
			</div>
			{tab === "registry" ? (
				<div className="market-panel">
					<form
						className="market-toolbar"
						onSubmit={(event) => {
							event.preventDefault();
							setSearch(query.trim());
							setCursors([""]);
						}}
					>
						<Search size={14} />
						<TextInput
							aria-label="搜索 MCP 服务"
							placeholder="搜索服务名称，至少三个字符"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<Button type="submit" disabled={query.trim().length > 0 && [...query.trim()].length < 3}>
							搜索
						</Button>
					</form>
					{registry.isLoading ? (
						<div className="settings-loading">
							<Spinner />
							正在读取官方目录…
						</div>
					) : registry.isError ? (
						<div className="form-error" role="alert">
							{errorMessage(registry.error)}{" "}
							<button className="link" type="button" onClick={() => void registry.refetch()}>
								重试
							</button>
						</div>
					) : null}
					<div className="market-list">
						{registry.data?.servers.map((server) => (
							<RegistryCard
								key={server.name}
								server={server}
								busy={previewRegistry.isPending}
								onPreview={(name, version, target) => previewRegistry.mutate({ name, version, target })}
							/>
						))}
					</div>
					{registry.isSuccess && registry.data.servers.length === 0 ? (
						<div className="settings-empty">没有匹配的 MCP 服务。</div>
					) : null}
					<div className="market-pagination">
						<Button
							size="sm"
							disabled={cursors.length <= 1 || registry.isFetching}
							onClick={() => setCursors(cursors.slice(0, -1))}
						>
							上一页
						</Button>
						<Button
							size="sm"
							disabled={!registry.data?.nextCursor || registry.isFetching}
							onClick={() => setCursors([...cursors, registry.data?.nextCursor ?? ""])}
						>
							下一页
						</Button>
					</div>
				</div>
			) : tab === "github" ? (
				<div className="market-panel">
					<form
						className="market-toolbar"
						onSubmit={(event) => {
							event.preventDefault();
							browse.mutate();
						}}
					>
						<TextInput
							aria-label="GitHub 仓库"
							placeholder="owner/repository"
							value={repository}
							onChange={(event) => setRepository(event.target.value)}
						/>
						<TextInput
							aria-label="Git 引用"
							placeholder="分支、标签或提交（可选）"
							value={ref}
							onChange={(event) => setRef(event.target.value)}
						/>
						<Button type="submit" disabled={browse.isPending || !repository.trim()}>
							{browse.isPending ? "正在读取…" : "浏览技能"}
						</Button>
					</form>
					<div className="market-suggestions">
						<span>仓库示例：</span>
						{["anthropics/skills", "vercel-labs/agent-skills"].map((repo) => (
							<button
								className="link"
								type="button"
								key={repo}
								onClick={() => {
									setRepository(repo);
									setRef("");
								}}
							>
								{repo}
							</button>
						))}
					</div>
					{browse.isError ? (
						<div className="form-error" role="alert">
							{errorMessage(browse.error)}
						</div>
					) : null}
					{browse.data ? (
						<>
							<div className="market-meta">
								<span>{browse.data.repository}</span>
								<span className="mono">{browse.data.commit}</span>
							</div>
							<div className="market-list">
								{browse.data.skills.map((skill) => (
									<article className="market-row" key={skill.path}>
										<strong>{skill.name}</strong>
										<p className="mono">{skill.path}</p>
										<Button
											size="sm"
											disabled={previewGithub.isPending}
											onClick={() => previewGithub.mutate(skill.path)}
										>
											预览安装
										</Button>
									</article>
								))}
							</div>
							{browse.data.skills.length === 0 ? (
								<div className="settings-empty">此仓库没有发现 SKILL.md。</div>
							) : null}
						</>
					) : (
						<p className="settings-card__text">
							输入公开 GitHub 仓库，选择技能后按精确提交导入。仅下载所选技能目录，不执行安装脚本。
						</p>
					)}
				</div>
			) : tab === "bundle" ? (
				<div className="market-panel">
					<div className="market-upload">
						<Download size={24} />
						<h2>导入 MCP Bundle</h2>
						<p>选择 .mcpb 文件，检查来源、版本和运行命令，再填写插件所需配置。</p>
						<input
							aria-label="MCP Bundle 文件"
							type="file"
							accept=".mcpb"
							disabled={upload.isPending}
							onChange={(event) => {
								const file = event.target.files?.[0];
								if (file) upload.mutate(file);
								event.target.value = "";
							}}
						/>
						{upload.isPending ? <Spinner /> : null}
					</div>
					{upload.isError ? (
						<div className="form-error" role="alert">
							{errorMessage(upload.error)}
						</div>
					) : null}
				</div>
			) : tab === "apps" ? (
				<AppsPanel workspaceId={workspaceId} />
			) : (
				<div className="market-panel">
					{installed.isError ? <div className="form-error">{errorMessage(installed.error)}</div> : null}
					{installed.data?.length === 0 ? <div className="settings-empty">还没有安装市场插件。</div> : null}
					{installed.data?.map((entry) => (
						<article className="market-row" key={entry.id}>
							<div className="market-row__head">
								<Package size={16} />
								<strong>{entry.name}</strong>
								<span className={entry.enabled ? "pill pill--ok" : "pill pill--quiet"}>
									{entry.enabled ? "已启用" : "已停用"}
								</span>
							</div>
							<p>{entry.description}</p>
							<div className="market-meta">
								<span>{entry.source.kind}</span>
								<span className="mono">{entry.version}</span>
							</div>
							<div className="market-row__actions">
								<Button
									size="sm"
									disabled={change.isPending}
									onClick={() => change.mutate({ id: entry.id, enabled: !entry.enabled })}
								>
									{entry.enabled ? "停用" : "启用"}
								</Button>
								{entry.source.kind !== "bundle" ? (
									<Button size="sm" disabled={update.isPending} onClick={() => update.mutate(entry.id)}>
										检查更新
									</Button>
								) : null}
								<Button variant="danger" size="sm" onClick={() => setRemove(entry)}>
									<Trash2 size={11} />
									卸载
								</Button>
							</div>
						</article>
					))}
				</div>
			)}
			{preview ? (
				<InstallDialog
					key={preview.token}
					preview={preview}
					onClose={() => setPreview(undefined)}
					onInstalled={() => {
						setPreview(undefined);
						refresh();
						toast.push("插件已安装");
					}}
				/>
			) : null}
			{remove ? (
				<Modal
					open
					title={`卸载 ${remove.name}？`}
					onClose={() => setRemove(undefined)}
					footer={
						<>
							<Button onClick={() => setRemove(undefined)}>取消</Button>
							<Button
								variant="danger"
								disabled={uninstall.isPending}
								onClick={() => uninstall.mutate(remove.id)}
							>
								确认卸载
							</Button>
						</>
					}
				>
					<p>此插件将从已安装列表和后续会话中移除。文件副本保留在本机备份目录。</p>
				</Modal>
			) : null}
		</div>
	);
}
