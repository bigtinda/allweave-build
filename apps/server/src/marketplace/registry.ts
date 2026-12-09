import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { McpServerConfig } from "@allweave/kernel-adapters";
import { z } from "zod";
import type { MarketField, RegistryPage, RegistryServer, RegistryValue } from "../../../shared/src/marketplace.ts";
import { HttpError } from "../security.ts";
import { downloadJson, type MarketFetch } from "./network.ts";

const valueSchema: z.ZodType<RegistryValue> = z.lazy(() =>
	z.object({
		name: z.string().optional(),
		value: z.string().optional(),
		default: z.string().optional(),
		description: z.string().optional(),
		isRequired: z.boolean().optional(),
		isSecret: z.boolean().optional(),
		format: z.string().optional(),
		choices: z.array(z.string()).optional(),
		variables: z.record(z.string(), valueSchema).optional(),
	}),
);
const argumentSchema = z.object({
	type: z.enum(["positional", "named"]),
	name: z.string().optional(),
	value: z.string().optional(),
	default: z.string().optional(),
	valueHint: z.string().optional(),
	description: z.string().optional(),
	isRequired: z.boolean().optional(),
	isSecret: z.boolean().optional(),
	choices: z.array(z.string()).optional(),
	variables: z.record(z.string(), valueSchema).optional(),
});
const serverSchema = z.object({
	name: z.string().min(1).max(300),
	title: z.string().optional(),
	description: z.string(),
	version: z.string().min(1),
	repository: z.object({ url: z.string() }).optional(),
	packages: z
		.array(
			z.object({
				registryType: z.string(),
				identifier: z.string(),
				version: z.string(),
				runtimeHint: z.string().optional(),
				transport: z.object({ type: z.string() }),
				environmentVariables: z.array(valueSchema).optional(),
				runtimeArguments: z.array(argumentSchema).optional(),
				packageArguments: z.array(argumentSchema).optional(),
			}),
		)
		.optional(),
	remotes: z
		.array(z.object({ type: z.string(), url: z.string(), headers: z.array(valueSchema).optional() }))
		.optional(),
});
const recordSchema = z.object({
	server: serverSchema,
	_meta: z.record(z.string(), z.unknown()).optional(),
});

export const REGISTRY_ORIGIN = "https://registry.modelcontextprotocol.io";

export async function searchRegistry(fetcher: MarketFetch, search = "", cursor?: string): Promise<RegistryPage> {
	if (search && [...search.trim()].length < 3) throw new HttpError(400, "MCP Registry 搜索至少需要三个字符");
	const url = new URL("/v0.1/servers", REGISTRY_ORIGIN);
	url.searchParams.set("version", "latest");
	url.searchParams.set("limit", "30");
	if (search) url.searchParams.set("search", search.trim());
	if (cursor) url.searchParams.set("cursor", cursor);
	const page = z
		.object({
			servers: z.array(recordSchema),
			metadata: z.object({ nextCursor: z.string().optional() }).optional(),
		})
		.parse(await downloadJson(url.href, fetcher));
	return {
		servers: page.servers
			.filter((record) => {
				const meta = record._meta?.["io.modelcontextprotocol.registry/official"];
				return !meta || typeof meta !== "object" || !("status" in meta) || meta.status === "active";
			})
			.map((record) => record.server),
		nextCursor: page.metadata?.nextCursor,
	};
}

export async function registryServer(fetcher: MarketFetch, name: string, version = "latest"): Promise<RegistryServer> {
	const record = recordSchema.parse(
		await downloadJson(
			`${REGISTRY_ORIGIN}/v0.1/servers/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`,
			fetcher,
		),
	);
	const meta = record._meta?.["io.modelcontextprotocol.registry/official"];
	if (meta && typeof meta === "object" && "status" in meta && meta.status !== "active") {
		throw new HttpError(400, "此 MCP 服务版本已停用");
	}
	return record.server;
}

export function registryConfiguration(
	server: RegistryServer,
	target: string,
): {
	fields: MarketField[];
	command?: string;
	args?: string[];
	url?: string;
	build(values: Record<string, string | number | boolean>): McpServerConfig;
} {
	const fields: MarketField[] = [];
	const collect = (value: RegistryValue, key: string) => {
		if (value.variables) {
			for (const [variable, spec] of Object.entries(value.variables)) {
				fields.push({
					key: `${key}.${variable}`,
					label: spec.name ?? variable,
					description: spec.description,
					required: spec.isRequired === true,
					secret: spec.isSecret,
					type: "string",
					default: spec.default,
					choices: spec.choices,
				});
			}
		} else if (value.value === undefined) {
			fields.push({
				key,
				label: value.name ?? key,
				description: value.description,
				required: value.isRequired === true,
				secret: value.isSecret,
				type: "string",
				default: value.default,
				choices: value.choices,
			});
		}
	};
	const resolveValue = (
		value: RegistryValue,
		key: string,
		values: Record<string, string | number | boolean>,
	): string => {
		let text = value.value ?? String(values[key] ?? value.default ?? "");
		if (value.variables) {
			for (const [name, spec] of Object.entries(value.variables)) {
				const supplied = String(values[`${key}.${name}`] ?? spec.default ?? "");
				if (spec.isRequired && !supplied) throw new HttpError(400, `请填写 ${name}`);
				text = text.replaceAll(`{${name}}`, supplied);
			}
		}
		if (value.isRequired && !text) throw new HttpError(400, `请填写 ${value.name ?? key}`);
		if (value.choices?.length && text && !value.choices.includes(text))
			throw new HttpError(400, "配置值不在允许的选项中");
		return text;
	};
	const [kind, rawIndex] = target.split(":");
	const index = Number(rawIndex);
	if (!Number.isInteger(index) || index < 0) throw new HttpError(400, "无效的安装方式");
	if (kind === "remote") {
		const remote = server.remotes?.[index];
		if (!remote || remote.type !== "streamable-http") throw new HttpError(400, "请选择 Streamable HTTP 接口");
		const url = new URL(remote.url);
		if (url.protocol !== "https:" || url.username || url.password)
			throw new HttpError(400, "Registry 远程服务必须使用 HTTPS");
		for (const [i, header] of (remote.headers ?? []).entries()) collect(header, `header.${i}`);
		return {
			fields,
			url: url.href,
			build(values) {
				const headers: Record<string, string> = {};
				for (const [i, header] of (remote.headers ?? []).entries()) {
					if (!header.name || !/^[!#$%&'*+.^_`|~\w-]+$/u.test(header.name))
						throw new HttpError(400, "无效的 Header 名称");
					const value = resolveValue(header, `header.${i}`, values);
					if (/[\r\n]/u.test(value)) throw new HttpError(400, "Header 不能包含换行");
					if (value) headers[header.name] = value;
				}
				return { url: url.href, ...(Object.keys(headers).length ? { headers } : {}), enabled: true };
			},
		};
	}
	const pkg = kind === "package" ? server.packages?.[index] : undefined;
	if (
		!pkg ||
		pkg.registryType !== "npm" ||
		pkg.transport.type !== "stdio" ||
		(pkg.runtimeHint && pkg.runtimeHint !== "npx")
	) {
		throw new HttpError(400, "此安装方式暂不支持；请选择 npm/stdio 或 Streamable HTTP");
	}
	if (
		!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/u.test(pkg.identifier) ||
		!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(pkg.version)
	) {
		throw new HttpError(400, "npm 包必须指定有效名称和精确版本");
	}
	const npx = join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
	if (!existsSync(npx)) throw new HttpError(400, "本机 Node.js 缺少 npm；请安装完整 Node.js 或选择远程接口");
	// Host controls the package runner; registry runtime flags cannot change npm's installation policy.
	if (pkg.runtimeArguments?.length) throw new HttpError(400, "此包需要自定义运行器参数，暂不支持自动安装");
	for (const [i, env] of (pkg.environmentVariables ?? []).entries()) collect(env, `env.${i}`);
	for (const [i, argument] of (pkg.packageArguments ?? []).entries()) collect(argument, `arg.${i}`);
	const args = [npx, "--yes", "--ignore-scripts", `${pkg.identifier}@${pkg.version}`];
	return {
		fields,
		command: process.execPath,
		args,
		build(values) {
			const env: Record<string, string> = {};
			for (const [i, variable] of (pkg.environmentVariables ?? []).entries()) {
				if (!variable.name || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(variable.name))
					throw new HttpError(400, "无效的环境变量名");
				env[variable.name] = resolveValue(variable, `env.${i}`, values);
			}
			for (const key of Object.keys(env)) if (key.toLowerCase() === "npm_config_ignore_scripts") delete env[key];
			env.NPM_CONFIG_IGNORE_SCRIPTS = "true";
			const commandArgs = [...args];
			for (const [i, argument] of (pkg.packageArguments ?? []).entries()) {
				const value = resolveValue(argument, `arg.${i}`, values);
				if (!value && !argument.isRequired) continue;
				if (argument.type === "named" && argument.name) commandArgs.push(argument.name);
				if (value) commandArgs.push(value);
			}
			return { command: process.execPath, args: commandArgs, env, enabled: true };
		},
	};
}
