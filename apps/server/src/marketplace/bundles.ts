import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { McpServerConfig } from "@allweave/kernel-adapters";
import { z } from "zod";
import type { MarketField } from "../../../shared/src/marketplace.ts";
import { HttpError } from "../security.ts";
import { safePackagePath, unpackBundle } from "./archive.ts";

const configSchema = z.object({
	command: z.string().min(1),
	args: z.array(z.string()).optional(),
	env: z.record(z.string(), z.string()).optional(),
});
const userFieldSchema = z.object({
	type: z.enum(["string", "number", "boolean", "directory", "file"]),
	title: z.string(),
	description: z.string().optional(),
	required: z.boolean().optional(),
	sensitive: z.boolean().optional(),
	default: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
	multiple: z.boolean().optional(),
	min: z.number().optional(),
	max: z.number().optional(),
});
const manifestSchema = z.object({
	manifest_version: z.enum(["0.1", "0.2", "0.3", "0.4"]),
	name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/u),
	version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u),
	description: z.string(),
	display_name: z.string().optional(),
	license: z.string().optional(),
	author: z.object({ name: z.string() }),
	server: z.object({
		type: z.enum(["node", "python", "binary", "uv"]),
		entry_point: z.string(),
		mcp_config: configSchema
			.extend({ platform_overrides: z.object({ win32: configSchema.partial().optional() }).optional() })
			.optional(),
	}),
	compatibility: z.object({ platforms: z.array(z.string()).optional() }).optional(),
	user_config: z.record(z.string(), userFieldSchema).optional(),
});

export function inspectBundle(bytes: Buffer) {
	const files = unpackBundle(bytes);
	const raw = files.get("manifest.json");
	if (!raw || raw.length > 256 * 1024) throw new HttpError(400, "MCP Bundle 根目录必须包含 manifest.json");
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw.toString("utf8"));
	} catch {
		throw new HttpError(400, "manifest.json 不是有效的 JSON");
	}
	const manifest = manifestSchema.parse(parsed);
	if (manifest.compatibility?.platforms && !manifest.compatibility.platforms.includes("win32"))
		throw new HttpError(400, "此插件不支持 Windows");
	const entry = safePackagePath(manifest.server.entry_point);
	if (!files.has(entry) && !(manifest.server.type === "binary" && files.has(`${entry}.exe`)))
		throw new HttpError(400, "插件缺少声明的入口文件");
	if (manifest.server.type === "uv" && !files.has("pyproject.toml"))
		throw new HttpError(400, "UV 插件缺少 pyproject.toml");
	const fields: MarketField[] = [];
	for (const [key, field] of Object.entries(manifest.user_config ?? {})) {
		if (!/^[A-Za-z0-9_-]+$/u.test(key)) throw new HttpError(400, "无效的插件配置键");
		fields.push({
			key,
			label: field.title,
			description: field.description,
			required: field.required ?? false,
			secret: field.sensitive,
			type: field.type === "number" || field.type === "boolean" ? field.type : "string",
			default: Array.isArray(field.default) ? field.default.join("\n") : field.default,
			multiple: field.multiple,
		});
	}
	const base = manifest.server.mcp_config;
	const config = base
		? { ...base, ...base.platform_overrides?.win32, env: { ...base.env, ...base.platform_overrides?.win32?.env } }
		: undefined;
	const build = (values: Record<string, string | number | boolean>, directory: string): McpServerConfig => {
		const variables: Record<string, string | string[]> = {
			__dirname: directory,
			HOME: homedir(),
			DESKTOP: join(homedir(), "Desktop"),
			DOCUMENTS: join(homedir(), "Documents"),
			DOWNLOADS: join(homedir(), "Downloads"),
			pathSeparator: sep,
			"/": sep,
		};
		for (const [key, field] of Object.entries(manifest.user_config ?? {})) {
			const rawValue = values[key] ?? field.default;
			const value = field.multiple
				? Array.isArray(rawValue)
					? rawValue
					: String(rawValue ?? "")
							.split(/\r?\n/u)
							.filter(Boolean)
				: rawValue;
			if (field.required && (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)))
				throw new HttpError(400, `请填写 ${field.title}`);
			if (field.multiple) {
				variables[`user_config.${key}`] = value as string[];
				continue;
			}
			if (
				value !== undefined &&
				typeof value !== (field.type === "number" || field.type === "boolean" ? field.type : "string")
			) {
				throw new HttpError(400, `${field.title} 类型错误`);
			}
			if (
				typeof value === "number" &&
				(!Number.isFinite(value) ||
					(field.min !== undefined && value < field.min) ||
					(field.max !== undefined && value > field.max))
			) {
				throw new HttpError(400, `${field.title} 超出允许范围`);
			}
			variables[`user_config.${key}`] = value === undefined ? "" : String(value);
		}
		const substitute = (value: string): string =>
			value.replace(/\$\{([^}]+)\}/gu, (_match, key: string) => {
				if (!Object.hasOwn(variables, key)) throw new HttpError(400, `不支持的插件变量：${key}`);
				const replacement = variables[key];
				if (Array.isArray(replacement)) throw new HttpError(400, "多选配置必须作为独立命令参数");
				return replacement;
			});
		for (const field of fields) {
			if (values[field.key] !== undefined) continue;
			const key = `user_config.${field.key}`;
			const value = variables[key];
			variables[key] = Array.isArray(value) ? value.map(substitute) : substitute(value);
		}
		let command = config
			? substitute(config.command)
			: manifest.server.type === "node"
				? process.execPath
				: manifest.server.type === "python"
					? "python"
					: manifest.server.type === "uv"
						? "uv"
						: join(directory, entry);
		if (command === "node") command = process.execPath;
		if (manifest.server.type === "binary" && !isAbsolute(command)) command = resolve(directory, command);
		if (manifest.server.type === "binary" && !command.toLowerCase().endsWith(".exe")) command += ".exe";
		const args =
			config?.args?.flatMap((argument) => {
				const variable = argument.match(/^\$\{([^}]+)\}$/u)?.[1];
				const expanded = variable && variables[variable];
				return Array.isArray(expanded) ? expanded : [substitute(argument)];
			}) ??
			(manifest.server.type === "binary"
				? []
				: manifest.server.type === "uv"
					? ["run", "--project", directory, join(directory, entry)]
					: [join(directory, entry)]);
		const env = Object.fromEntries(Object.entries(config?.env ?? {}).map(([key, value]) => [key, substitute(value)]));
		return { command, args, cwd: directory, env, enabled: true };
	};
	return {
		manifest,
		files,
		fields,
		build,
		command: config?.command ?? manifest.server.type,
		args: config?.args ?? [entry],
	};
}
