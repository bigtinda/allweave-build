import { useMutation } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import type { MarketPreview } from "../../../../shared/src/marketplace.ts";
import { Markdown } from "../../components/Markdown.tsx";
import { Button, Field, Modal, TextInput } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";

export function InstallDialog({
	preview,
	onClose,
	onInstalled,
}: {
	preview: MarketPreview;
	onClose(): void;
	onInstalled(): void;
}) {
	const [values, setValues] = useState<Record<string, string | number | boolean>>({});
	const install = useMutation({
		mutationFn: () => api("/marketplace/install", { token: preview.token, values }),
		onSuccess: onInstalled,
	});
	return (
		<Modal
			open
			title={`安装 ${preview.name}`}
			subtitle={preview.description}
			onClose={onClose}
			width={720}
			footer={
				<>
					<Button onClick={onClose} disabled={install.isPending}>
						取消
					</Button>
					<Button variant="primary" onClick={() => install.mutate()} disabled={install.isPending}>
						{install.isPending ? "正在安装…" : "确认安装"}
					</Button>
				</>
			}
		>
			<div className="market-review">
				<div className="market-meta">
					<span>{preview.kind === "skill" ? "GitHub Skill" : "MCP 服务"}</span>
					<span className="mono">{preview.version}</span>
					{preview.files ? <span>{preview.files} 个文件</span> : null}
				</div>
				{preview.source.kind === "github" ? (
					<a
						className="link"
						href={`https://github.com/${preview.source.repository}/tree/${preview.source.commit}/${preview.source.path === "." ? "" : preview.source.path}`}
						target="_blank"
						rel="noreferrer"
					>
						{preview.source.repository} / {preview.source.path} <ExternalLink size={11} />
					</a>
				) : null}
				{preview.url ? <div className="market-command">{preview.url}</div> : null}
				{preview.command ? (
					<div className="market-command">{[preview.command, ...(preview.args ?? [])].join(" ")}</div>
				) : null}
				{preview.license ? <div className="settings-card__hint">许可证：{preview.license}</div> : null}
				{preview.fields.map((field) => (
					<Field key={field.key} label={`${field.label}${field.required ? " *" : ""}`} hint={field.description}>
						{field.multiple ? (
							<textarea
								className="textarea"
								rows={4}
								aria-label={field.label}
								placeholder="每行填写一项"
								value={String(values[field.key] ?? field.default ?? "")}
								onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
							/>
						) : field.type === "boolean" ? (
							<input
								aria-label={field.label}
								type="checkbox"
								checked={Boolean(values[field.key] ?? field.default)}
								onChange={(event) => setValues({ ...values, [field.key]: event.target.checked })}
							/>
						) : field.choices?.length ? (
							<select
								aria-label={field.label}
								className="field"
								value={String(values[field.key] ?? field.default ?? "")}
								onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
							>
								<option value="">请选择</option>
								{field.choices.map((choice) => (
									<option key={choice}>{choice}</option>
								))}
							</select>
						) : (
							<TextInput
								aria-label={field.label}
								type={field.secret ? "password" : field.type === "number" ? "number" : "text"}
								autoComplete="off"
								value={String(values[field.key] ?? field.default ?? "")}
								onChange={(event) =>
									setValues({
										...values,
										[field.key]:
											field.type === "number" && event.target.value !== ""
												? Number(event.target.value)
												: event.target.value,
									})
								}
							/>
						)}
					</Field>
				))}
				{preview.readme ? (
					<details>
						<summary>查看技能说明</summary>
						<Markdown text={preview.readme} />
					</details>
				) : null}
				<p className="settings-card__hint">
					{preview.kind === "skill"
						? "技能及附属文件将保存在本机，后续会话可按需读取。"
						: "安装后启用此服务；连接时可能启动本机程序或访问所示接口。"}
				</p>
				{install.isError ? (
					<div className="form-error" role="alert">
						{errorMessage(install.error)}
					</div>
				) : null}
			</div>
		</Modal>
	);
}
