import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import type {
	AppPluginField,
	AppPluginManifest,
	AppPluginRecord,
	AppPluginRegistry,
	InstalledAppPlugin,
} from "../../shared/src/plugins.ts";
import { HttpError } from "./security.ts";

const fieldId = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/u);
const fieldSchema = z.discriminatedUnion("type", [
	z
		.object({
			id: fieldId,
			label: z.string().trim().min(1).max(60),
			type: z.literal("text"),
			required: z.boolean(),
			default: z.string().max(4000).optional(),
		})
		.strict(),
	z
		.object({
			id: fieldId,
			label: z.string().trim().min(1).max(60),
			type: z.literal("number"),
			required: z.boolean(),
			default: z.number().finite().optional(),
		})
		.strict(),
	z
		.object({
			id: fieldId,
			label: z.string().trim().min(1).max(60),
			type: z.literal("date"),
			required: z.boolean(),
			default: z
				.string()
				.regex(/^\d{4}-\d{2}-\d{2}$/u)
				.optional(),
		})
		.strict(),
	z
		.object({
			id: fieldId,
			label: z.string().trim().min(1).max(60),
			type: z.literal("boolean"),
			required: z.boolean(),
			default: z.boolean().optional(),
		})
		.strict(),
	z
		.object({
			id: fieldId,
			label: z.string().trim().min(1).max(60),
			type: z.literal("select"),
			required: z.boolean(),
			options: z.array(z.string().trim().min(1).max(80)).min(1).max(30),
			default: z.string().trim().min(1).max(80).optional(),
		})
		.strict(),
]);

const manifestSchema = z
	.object({
		manifestVersion: z.literal(1),
		id: z.string().regex(/^[a-z][a-z0-9-]{2,48}$/u),
		name: z.string().trim().min(1).max(80),
		version: z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/u),
		description: z.string().trim().max(500).default(""),
		fields: z.array(fieldSchema).min(1).max(24),
		views: z
			.array(
				z
					.object({
						id: fieldId,
						title: z.string().trim().min(1).max(80),
						type: z.enum(["table", "board"]),
						groupBy: fieldId.optional(),
					})
					.strict(),
			)
			.min(1)
			.max(8),
		navigation: z
			.array(
				z
					.object({
						id: fieldId,
						title: z.string().trim().min(1).max(80),
						viewId: fieldId,
					})
					.strict(),
			)
			.min(1)
			.max(8),
	})
	.strict()
	.superRefine((manifest, context) => {
		const fieldIds = new Set<string>();
		for (const field of manifest.fields) {
			if (fieldIds.has(field.id)) context.addIssue({ code: "custom", message: `Duplicate field id: ${field.id}` });
			fieldIds.add(field.id);
			if (field.type === "select" && field.default !== undefined && !field.options.includes(field.default)) {
				context.addIssue({ code: "custom", message: `Field ${field.id} default is not one of its options` });
			}
		}
		const viewIds = new Set<string>();
		for (const view of manifest.views) {
			if (viewIds.has(view.id)) context.addIssue({ code: "custom", message: `Duplicate view id: ${view.id}` });
			viewIds.add(view.id);
			if (view.type === "board" && (!view.groupBy || !fieldIds.has(view.groupBy))) {
				context.addIssue({ code: "custom", message: `Board view ${view.id} must group by an existing field` });
			}
			if (view.groupBy && !fieldIds.has(view.groupBy)) {
				context.addIssue({ code: "custom", message: `Unknown groupBy field: ${view.groupBy}` });
			}
		}
		const navigationIds = new Set<string>();
		for (const entry of manifest.navigation) {
			if (navigationIds.has(entry.id)) {
				context.addIssue({ code: "custom", message: `Duplicate navigation id: ${entry.id}` });
			}
			navigationIds.add(entry.id);
			if (!viewIds.has(entry.viewId)) {
				context.addIssue({ code: "custom", message: `Unknown navigation view: ${entry.viewId}` });
			}
		}
	});

const recordSchema = z
	.object({
		id: z.string().uuid(),
		values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
		createdAt: z.string().datetime(),
		updatedAt: z.string().datetime(),
	})
	.strict();

const bundleSchema = z
	.object({
		bundleVersion: z.literal(1),
		manifest: z.unknown(),
		records: z.array(recordSchema).max(5000).default([]),
	})
	.strict()
	.transform((bundle) => ({
		...bundle,
		manifest: manifestSchema.parse(bundle.manifest),
	}));

interface RegistryFile {
	revision: number;
	plugins: InstalledAppPlugin[];
}

function isMissing(error: unknown): boolean {
	return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function fieldValueProblem(
	field: AppPluginField,
	value: unknown,
	options: { lenientSelect?: boolean } = {},
): string | undefined {
	if (field.type === "text") return typeof value === "string" && value.length <= 4000 ? undefined : "text";
	if (field.type === "number") return typeof value === "number" && Number.isFinite(value) ? undefined : "number";
	if (field.type === "boolean") return typeof value === "boolean" ? undefined : "boolean";
	if (field.type === "date")
		return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? undefined : "date";
	if (typeof value !== "string") return "select";
	// Reads stay lenient so an option removed by an upgrade does not erase old values.
	return options.lenientSelect || (field.options ?? []).includes(value) ? undefined : "select";
}

/** Validate record input for a write; unknown fields are rejected. */
function validateValues(manifest: AppPluginManifest, input: unknown): Record<string, string | number | boolean> {
	if (typeof input !== "object" || input === null || Array.isArray(input))
		throw new HttpError(400, "插件数据必须是对象");
	const values = input as Record<string, unknown>;
	const allowed = new Set(manifest.fields.map((field) => field.id));
	for (const key of Object.keys(values)) {
		if (!allowed.has(key)) throw new HttpError(400, `插件清单中没有字段 ${key}`);
	}
	const normalized: Record<string, string | number | boolean> = {};
	for (const field of manifest.fields) {
		const value = values[field.id];
		if (value === undefined || value === null || value === "") {
			if (field.required) {
				if (field.default !== undefined) normalized[field.id] = field.default;
				else throw new HttpError(400, `${field.label} 为必填项`);
			}
			continue;
		}
		if (fieldValueProblem(field, value) !== undefined) {
			throw new HttpError(400, `${field.label} 的值与字段类型不匹配`);
		}
		normalized[field.id] = value as string | number | boolean;
	}
	return normalized;
}

/**
 * Normalize stored values against the current manifest. Fields removed from the
 * manifest keep their old value in the file but are not returned; new required
 * fields fall back to their declared default so old records stay readable.
 */
function normalizeStoredValues(
	manifest: AppPluginManifest,
	values: Record<string, string | number | boolean>,
): Record<string, string | number | boolean> {
	const normalized: Record<string, string | number | boolean> = {};
	for (const field of manifest.fields) {
		const value = values[field.id];
		if (value === undefined) {
			if (field.default !== undefined) normalized[field.id] = field.default;
			continue;
		}
		if (fieldValueProblem(field, value, { lenientSelect: true }) === undefined) normalized[field.id] = value;
	}
	return normalized;
}

function compareVersions(left: string, right: string): number {
	const leftParts = left.split(".").map(Number);
	const rightParts = right.split(".").map(Number);
	for (let index = 0; index < 3; index += 1) {
		if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
	}
	return 0;
}

export function parseAppPluginManifest(content: string): AppPluginManifest {
	if (Buffer.byteLength(content, "utf8") > 96_000) throw new HttpError(413, "插件清单不能超过 96 KB");
	let input: unknown;
	try {
		input = JSON.parse(content);
	} catch {
		throw new HttpError(400, "插件清单不是有效的 JSON");
	}
	const result = manifestSchema.safeParse(input);
	if (!result.success) throw new HttpError(400, result.error.issues.map((issue) => issue.message).join("; "));
	return result.data;
}

export type PluginAuditAction = "install" | "enable" | "disable" | "remove" | "export" | "import";

export interface PluginAuditEntry {
	timestamp: string;
	action: PluginAuditAction;
	pluginId: string;
	detail?: string;
}

export class AppPluginManager {
	private directory: string;
	private recordsDirectory: string;
	private registryPath: string;
	private auditPath: string;
	private mutations = new Map<string, Promise<void>>();

	constructor(directory: string) {
		this.directory = join(directory, "plugins");
		this.recordsDirectory = join(directory, "plugin-data");
		this.registryPath = join(this.directory, "registry.json");
		this.auditPath = join(this.directory, "audit.jsonl");
	}

	/** Append one audit record; a failure to write must not block the action. */
	private async audit(action: PluginAuditAction, pluginId: string, detail?: string): Promise<void> {
		const entry: PluginAuditEntry = {
			timestamp: new Date().toISOString(),
			action,
			pluginId,
			...(detail ? { detail } : {}),
		};
		try {
			await mkdir(this.directory, { recursive: true });
			await appendFile(this.auditPath, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
		} catch {
			// Auditing is best effort; the lifecycle action already succeeded.
		}
	}

	/** Newest audit entries first. */
	async auditLog(limit = 200): Promise<PluginAuditEntry[]> {
		const content = await readFile(this.auditPath, "utf8").catch(() => "");
		const entries: PluginAuditEntry[] = [];
		for (const line of content.split("\n")) {
			if (!line.trim()) continue;
			try {
				entries.push(JSON.parse(line) as PluginAuditEntry);
			} catch {
				// Ignore a torn line rather than failing the read.
			}
		}
		return entries.reverse().slice(0, Math.max(1, limit));
	}

	async list(): Promise<AppPluginRegistry> {
		const registry = await this.readRegistry();
		return {
			revision: registry.revision,
			plugins: registry.plugins.map((plugin) => ({ ...plugin })),
		};
	}

	async enabledManifests(): Promise<AppPluginManifest[]> {
		const registry = await this.readRegistry();
		return registry.plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.manifest);
	}

	async validate(
		manifest: AppPluginManifest,
	): Promise<{ valid: true; pluginId: string; version: string; replacesVersion?: string }> {
		const registry = await this.readRegistry();
		const current = registry.plugins.find((entry) => entry.manifest.id === manifest.id);
		const digest = createHash("sha256")
			.update(`${JSON.stringify(manifest, null, 2)}\n`)
			.digest("hex");
		if (current?.digest === digest) {
			return {
				valid: true,
				pluginId: manifest.id,
				version: manifest.version,
				replacesVersion: current.manifest.version,
			};
		}
		this.assertUpdateCompatible(current, manifest);
		return {
			valid: true,
			pluginId: manifest.id,
			version: manifest.version,
			...(current ? { replacesVersion: current.manifest.version } : {}),
		};
	}

	async install(manifest: AppPluginManifest): Promise<InstalledAppPlugin> {
		const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
		const digest = createHash("sha256").update(serialized).digest("hex");
		const installedAt = new Date().toISOString();
		const releasePath = join(this.directory, "releases", manifest.id, digest, "plugin.json");
		const installed = await this.mutateRegistry(async (registry) => {
			const current = registry.plugins.find((entry) => entry.manifest.id === manifest.id);
			if (current && current.digest === digest) {
				if (!current.enabled) {
					current.enabled = true;
					registry.revision += 1;
				}
				return { ...current };
			}
			this.assertUpdateCompatible(current, manifest);
			await this.writeJson(releasePath, manifest);
			const next: InstalledAppPlugin = { digest, enabled: true, installedAt, manifest };
			if (current) registry.plugins[registry.plugins.indexOf(current)] = next;
			else registry.plugins.push(next);
			registry.revision += 1;
			return { ...next };
		});
		await this.audit("install", manifest.id, `version ${manifest.version}`);
		return installed;
	}

	private assertUpdateCompatible(current: InstalledAppPlugin | undefined, manifest: AppPluginManifest): void {
		if (!current) return;
		if (compareVersions(manifest.version, current.manifest.version) <= 0) {
			throw new HttpError(409, "插件更新版本必须高于当前版本");
		}
		const previous = new Map(current.manifest.fields.map((field) => [field.id, field] as const));
		for (const field of manifest.fields) {
			const before = previous.get(field.id);
			if (!before) {
				// A new required field must carry a default, otherwise old records cannot be read.
				if (field.required && field.default === undefined) {
					throw new HttpError(409, `新增必填字段 ${field.label} 必须提供默认值，否则旧记录无法迁移`);
				}
				continue;
			}
			if (before.type !== field.type) {
				throw new HttpError(409, `字段 ${field.label} 的类型不能修改（${before.type} → ${field.type}）`);
			}
			if (!before.required && field.required && field.default === undefined) {
				throw new HttpError(409, `字段 ${field.label} 变为必填时必须提供默认值`);
			}
		}
		// Removed fields are allowed: stored values stay in the file but are no longer returned.
	}

	async setEnabled(pluginId: string, enabled: boolean): Promise<InstalledAppPlugin> {
		const plugin = await this.mutateRegistry((registry) => {
			const entry = registry.plugins.find((candidate) => candidate.manifest.id === pluginId);
			if (!entry) throw new HttpError(404, "未找到应用插件");
			if (entry.enabled !== enabled) {
				entry.enabled = enabled;
				registry.revision += 1;
			}
			return { ...entry };
		});
		await this.audit(enabled ? "enable" : "disable", pluginId);
		return plugin;
	}

	async remove(pluginId: string): Promise<void> {
		await this.mutateRegistry((registry) => {
			const index = registry.plugins.findIndex((entry) => entry.manifest.id === pluginId);
			if (index === -1) throw new HttpError(404, "未找到应用插件");
			registry.plugins.splice(index, 1);
			registry.revision += 1;
		});
		await this.audit("remove", pluginId);
	}

	async getManifest(pluginId: string): Promise<AppPluginManifest> {
		const plugin = (await this.readRegistry()).plugins.find(
			(entry) => entry.manifest.id === pluginId && entry.enabled,
		);
		if (!plugin) throw new HttpError(404, "应用插件不存在或已停用");
		return plugin.manifest;
	}

	async listRecords(pluginId: string, workspaceId: string): Promise<AppPluginRecord[]> {
		const manifest = await this.getManifest(pluginId);
		return this.readRecords(pluginId, workspaceId, manifest);
	}

	/** Portable plugin bundle: the manifest plus the records of one workspace. */
	async exportBundle(
		pluginId: string,
		workspaceId: string,
	): Promise<{ bundleVersion: 1; manifest: AppPluginManifest; records: AppPluginRecord[] }> {
		const manifest = await this.getManifest(pluginId);
		const records = await this.readRecords(pluginId, workspaceId, manifest);
		await this.audit("export", pluginId, `${records.length} record(s) from ${workspaceId}`);
		return { bundleVersion: 1, manifest, records };
	}

	/**
	 * Install or upgrade a plugin from an exported bundle and copy its records
	 * into the target workspace. Unknown record ids are added; existing ids are
	 * updated, so importing the same bundle twice is safe.
	 */
	async importBundle(workspaceId: string, input: unknown): Promise<{ plugin: InstalledAppPlugin; imported: number }> {
		const parsed = bundleSchema.safeParse(input);
		if (!parsed.success) {
			throw new HttpError(400, `插件包格式无效：${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
		}
		const bundle = parsed.data;
		const plugin = await this.install(bundle.manifest);
		let imported = 0;
		await this.mutateRecords(bundle.manifest.id, workspaceId, async (records) => {
			const byId = new Map(records.map((record, index) => [record.id, index] as const));
			for (const record of bundle.records) {
				const index = byId.get(record.id);
				if (index === undefined) {
					byId.set(record.id, records.length);
					records.push(record);
				} else {
					records[index] = record;
				}
				imported += 1;
			}
			return imported;
		});
		await this.audit("import", bundle.manifest.id, `${imported} record(s) into ${workspaceId}`);
		return { plugin, imported };
	}

	async createRecord(pluginId: string, workspaceId: string, input: unknown): Promise<AppPluginRecord> {
		const manifest = await this.getManifest(pluginId);
		const values = validateValues(manifest, input);
		return this.mutateRecords(pluginId, workspaceId, async (records) => {
			const timestamp = new Date().toISOString();
			const record = { id: randomUUID(), values, createdAt: timestamp, updatedAt: timestamp };
			records.push(record);
			return record;
		});
	}

	async updateRecord(
		pluginId: string,
		workspaceId: string,
		recordId: string,
		input: unknown,
	): Promise<AppPluginRecord> {
		const manifest = await this.getManifest(pluginId);
		const result = await this.mutateRecords(pluginId, workspaceId, async (records) => {
			const index = records.findIndex((record) => record.id === recordId);
			if (index === -1) throw new HttpError(404, "未找到插件数据");
			const current = records[index];
			const updated: AppPluginRecord = {
				...current,
				values: validateValues(manifest, { ...current.values, ...(input as object) }),
				updatedAt: new Date().toISOString(),
			};
			records[index] = updated;
			return updated;
		});
		return result;
	}

	async deleteRecord(pluginId: string, workspaceId: string, recordId: string): Promise<void> {
		await this.getManifest(pluginId);
		await this.mutateRecords(pluginId, workspaceId, async (records) => {
			const index = records.findIndex((record) => record.id === recordId);
			if (index === -1) throw new HttpError(404, "未找到插件数据");
			records.splice(index, 1);
		});
	}

	private async readRegistry(): Promise<RegistryFile> {
		const content = await readFile(this.registryPath, "utf8").catch((error: unknown) => {
			if (isMissing(error)) return "";
			throw error;
		});
		if (!content) return { revision: 0, plugins: [] };
		let parsed: unknown;
		try {
			parsed = JSON.parse(content);
		} catch {
			throw new HttpError(500, "插件注册表损坏，无法读取");
		}
		const result = z
			.object({
				revision: z.number().int().nonnegative(),
				plugins: z.array(
					z
						.object({
							digest: z.string().regex(/^[a-f0-9]{64}$/u),
							enabled: z.boolean(),
							installedAt: z.string().datetime(),
							manifest: manifestSchema,
						})
						.strict(),
				),
			})
			.strict()
			.safeParse(parsed);
		if (!result.success) throw new HttpError(500, "插件注册表格式无效");
		return result.data;
	}

	private async mutateRegistry<T>(mutate: (registry: RegistryFile) => T | Promise<T>): Promise<T> {
		return this.serialized("registry", async () => {
			const registry = await this.readRegistry();
			const result = await mutate(registry);
			await this.writeJson(this.registryPath, registry);
			return result;
		});
	}

	private async readRecords(
		pluginId: string,
		workspaceId: string,
		manifest: AppPluginManifest,
	): Promise<AppPluginRecord[]> {
		const path = this.recordsPath(pluginId, workspaceId);
		const content = await readFile(path, "utf8").catch((error: unknown) => {
			if (isMissing(error)) return "[]";
			throw error;
		});
		if (Buffer.byteLength(content, "utf8") > 4_000_000) throw new HttpError(413, "插件工作区数据超过 4 MB 限额");
		let parsed: unknown;
		try {
			parsed = JSON.parse(content);
		} catch {
			throw new HttpError(500, "插件工作区数据损坏");
		}
		const result = z.array(recordSchema).max(5000).safeParse(parsed);
		if (!result.success) throw new HttpError(500, "插件工作区数据格式无效");
		for (const record of result.data) {
			record.values = normalizeStoredValues(manifest, record.values);
		}
		return result.data;
	}

	private async mutateRecords<T>(
		pluginId: string,
		workspaceId: string,
		mutate: (records: AppPluginRecord[]) => Promise<T>,
	): Promise<T> {
		const key = `${pluginId}:${workspaceId}`;
		return this.serialized(key, async () => {
			const manifest = await this.getManifest(pluginId);
			const records = await this.readRecords(pluginId, workspaceId, manifest);
			const result = await mutate(records);
			if (records.length > 5000) throw new HttpError(413, "插件记录不能超过 5000 条");
			const content = `${JSON.stringify(records, null, 2)}\n`;
			if (Buffer.byteLength(content, "utf8") > 4_000_000) throw new HttpError(413, "插件工作区数据超过 4 MB 限额");
			await this.writeJson(this.recordsPath(pluginId, workspaceId), records);
			return result;
		});
	}

	private async serialized<T>(key: string, operation: () => Promise<T>): Promise<T> {
		const previous = this.mutations.get(key) ?? Promise.resolve();
		let finish: () => void = () => {};
		const current = new Promise<void>((resolvePromise) => {
			finish = resolvePromise;
		});
		const tail = previous.then(
			() => current,
			() => current,
		);
		this.mutations.set(key, tail);
		await previous;
		try {
			return await operation();
		} finally {
			finish();
			if (this.mutations.get(key) === tail) this.mutations.delete(key);
		}
	}

	private recordsPath(pluginId: string, workspaceId: string): string {
		return join(this.recordsDirectory, pluginId, `${workspaceId}.json`);
	}

	private async writeJson(path: string, value: unknown): Promise<void> {
		await mkdir(dirname(path), { recursive: true });
		const temporary = `${path}.${randomUUID()}.tmp`;
		await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
		await rename(temporary, path);
	}
}
