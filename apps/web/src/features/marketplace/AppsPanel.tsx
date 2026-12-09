import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { McpAppTool, McpAppView } from "../../../../shared/src/marketplace.ts";
import { Button, Field, Modal, TextInput } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";

function InputForm({
	tool,
	onRun,
	busy,
}: {
	tool: McpAppTool;
	onRun(args: Record<string, unknown>): void;
	busy: boolean;
}) {
	const [values, setValues] = useState<Record<string, string | boolean>>({});
	const [error, setError] = useState("");
	const properties =
		tool.inputSchema.properties && typeof tool.inputSchema.properties === "object"
			? Object.entries(tool.inputSchema.properties as Record<string, unknown>)
			: [];
	const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : [];
	return (
		<form
			className="market-review"
			onSubmit={(event) => {
				event.preventDefault();
				try {
					const args: Record<string, unknown> = {};
					for (const [key, raw] of properties) {
						const schema = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
						const value = values[key] ?? schema.default;
						if (value === undefined || value === "") {
							if (required.includes(key)) throw new Error(`请填写 ${key}`);
							continue;
						}
						args[key] =
							schema.type === "number" || schema.type === "integer"
								? Number(value)
								: schema.type === "object" || schema.type === "array"
									? JSON.parse(String(value))
									: value;
					}
					setError("");
					onRun(args);
				} catch (failure) {
					setError(errorMessage(failure));
				}
			}}
		>
			{properties.map(([key, raw]) => {
				const schema = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
				return (
					<Field
						key={key}
						label={`${typeof schema.title === "string" ? schema.title : key}${required.includes(key) ? " *" : ""}`}
						hint={typeof schema.description === "string" ? schema.description : undefined}
					>
						{schema.type === "boolean" ? (
							<input
								type="checkbox"
								checked={Boolean(values[key] ?? schema.default)}
								onChange={(event) => setValues({ ...values, [key]: event.target.checked })}
							/>
						) : Array.isArray(schema.enum) ? (
							<select
								className="field"
								value={String(values[key] ?? schema.default ?? "")}
								onChange={(event) => setValues({ ...values, [key]: event.target.value })}
							>
								<option value="">请选择</option>
								{schema.enum
									.filter((item): item is string => typeof item === "string")
									.map((item) => (
										<option key={item}>{item}</option>
									))}
							</select>
						) : schema.type === "object" || schema.type === "array" ? (
							<textarea
								className="textarea mono"
								rows={4}
								aria-label={key}
								placeholder={schema.type === "array" ? "[]" : "{}"}
								value={String(values[key] ?? "")}
								onChange={(event) => setValues({ ...values, [key]: event.target.value })}
							/>
						) : (
							<TextInput
								type={schema.type === "number" || schema.type === "integer" ? "number" : "text"}
								value={String(values[key] ?? schema.default ?? "")}
								onChange={(event) => setValues({ ...values, [key]: event.target.value })}
							/>
						)}
					</Field>
				);
			})}
			{properties.length === 0 ? <p>此工具不需要填写参数。</p> : null}
			{error ? <div className="form-error">{error}</div> : null}
			<Button type="submit" variant="primary" disabled={busy}>
				{busy ? "正在运行…" : "确认运行并打开"}
			</Button>
		</form>
	);
}

export function AppsPanel({ workspaceId }: { workspaceId: string }) {
	const [server, setServer] = useState("");
	const [tool, setTool] = useState<McpAppTool>();
	const [view, setView] = useState<McpAppView>();
	const servers = useQuery({
		queryKey: ["marketplace", "app-servers", workspaceId],
		enabled: Boolean(workspaceId),
		queryFn: () => api<{ servers: string[] }>(`/marketplace/apps/servers?workspaceId=${workspaceId}`),
	});
	const tools = useMutation({
		mutationFn: () => api<McpAppTool[]>("/marketplace/apps/tools", { workspaceId, server }),
		onSuccess: () => setTool(undefined),
	});
	const open = useMutation({
		mutationFn: (input: Record<string, unknown>) =>
			api<McpAppView>("/marketplace/apps/open", { workspaceId, server: tool?.server, tool: tool?.name, input }),
		onSuccess: (result) => {
			setView(result);
			setTool(undefined);
		},
	});
	const close = () => {
		if (view) void api(`/marketplace/apps/${view.id}`, undefined, "DELETE");
		setView(undefined);
	};
	return (
		<div className="market-panel">
			<p className="settings-card__text">
				连接已启用的 MCP 服务，打开其提供的交互界面。界面中的后续工具调用会逐次请求确认。
			</p>
			{!workspaceId ? (
				<div className="settings-empty">先选择一个工作区。</div>
			) : (
				<form
					className="market-toolbar"
					onSubmit={(event) => {
						event.preventDefault();
						tools.mutate();
					}}
				>
					<select
						className="field"
						aria-label="MCP 应用服务"
						value={server}
						onChange={(event) => {
							setServer(event.target.value);
							tools.reset();
						}}
					>
						<option value="">选择 MCP 服务</option>
						{servers.data?.servers.map((name) => (
							<option key={name}>{name}</option>
						))}
					</select>
					<Button type="submit" disabled={!server || tools.isPending}>
						{tools.isPending ? "正在连接…" : "连接并查找应用"}
					</Button>
				</form>
			)}
			{servers.isError ? <div className="form-error">{errorMessage(servers.error)}</div> : null}
			{tools.isError ? <div className="form-error">{errorMessage(tools.error)}</div> : null}
			{tools.isSuccess && tools.data.length === 0 ? (
				<div className="settings-empty">此服务没有提供 MCP Apps 界面。</div>
			) : null}
			<div className="market-list">
				{tools.data?.map((entry) => (
					<article className="market-row" key={entry.name}>
						<strong>{entry.title ?? entry.name}</strong>
						<p>{entry.description}</p>
						<Button
							size="sm"
							onClick={() => {
								setTool(entry);
								open.reset();
							}}
						>
							打开应用
						</Button>
					</article>
				))}
			</div>
			{tool ? (
				<Modal
					open
					title={tool.title ?? tool.name}
					subtitle={tool.description}
					onClose={() => setTool(undefined)}
					width={680}
				>
					<InputForm key={tool.name} tool={tool} onRun={(input) => open.mutate(input)} busy={open.isPending} />
					{open.isError ? <div className="form-error">{errorMessage(open.error)}</div> : null}
				</Modal>
			) : null}
			{view ? (
				<Modal
					open
					title={view.tool.title ?? view.tool.name}
					onClose={close}
					width={1080}
					footer={<Button onClick={close}>关闭应用</Button>}
				>
					<iframe
						className="market-app-frame"
						title={view.tool.title ?? view.tool.name}
						src={`/mcp-app.html#${view.id}`}
					/>
				</Modal>
			) : null}
		</div>
	);
}
