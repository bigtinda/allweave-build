import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { AppPluginManager, parseAppPluginManifest } from "../src/app-plugins.ts";
import { HttpError } from "../src/security.ts";

function manifest(version: string, required = false, label = "Title") {
	return parseAppPluginManifest(
		JSON.stringify({
			manifestVersion: 1,
			id: "project-tasks",
			name: "Project tasks",
			version,
			description: "Workspace task records",
			fields: [{ id: "title", label, type: "text", required }],
			views: [{ id: "table", title: "Tasks", type: "table" }],
			navigation: [{ id: "tasks", title: "Tasks", viewId: "table" }],
		}),
	);
}

test("application plugin records stay isolated by workspace and persist across manager restart", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-"));
	try {
		const workspaceA = randomUUID();
		const workspaceB = randomUUID();
		const manager = new AppPluginManager(directory);
		await manager.install(manifest("1.0.0"));
		const record = await manager.createRecord("project-tasks", workspaceA, { title: "Prepare release" });
		assert.equal(record.values.title, "Prepare release");
		assert.deepEqual(await manager.listRecords("project-tasks", workspaceB), []);

		const restarted = new AppPluginManager(directory);
		assert.deepEqual(await restarted.listRecords("project-tasks", workspaceA), [record]);
		await restarted.setEnabled("project-tasks", false);
		await assert.rejects(restarted.listRecords("project-tasks", workspaceA), (error: unknown) => {
			return error instanceof HttpError && error.statusCode === 404;
		});
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("plugin updates require a higher version and keep declared fields compatible", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-update-"));
	try {
		const manager = new AppPluginManager(directory);
		await manager.install(manifest("1.0.0"));
		const updated = await manager.install(manifest("1.1.0", false, "Task title"));
		assert.equal(updated.manifest.version, "1.1.0");

		await assert.rejects(manager.install(manifest("1.1.0", false, "Renamed")), (error: unknown) => {
			return error instanceof HttpError && error.statusCode === 409;
		});
		await assert.rejects(manager.install(manifest("1.2.0", true)), (error: unknown) => {
			return error instanceof HttpError && error.statusCode === 409;
		});
		assert.equal((await manager.list()).plugins[0]?.manifest.version, "1.1.0");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

function customManifest(version: string, fields: Array<Record<string, unknown>>) {
	return parseAppPluginManifest(
		JSON.stringify({
			manifestVersion: 1,
			id: "project-tasks",
			name: "Project tasks",
			version,
			description: "Workspace task records",
			fields,
			views: [{ id: "table", title: "Tasks", type: "table" }],
			navigation: [{ id: "tasks", title: "Tasks", viewId: "table" }],
		}),
	);
}

test("a new required field with a default backfills existing records", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-migrate-"));
	try {
		const workspace = randomUUID();
		const manager = new AppPluginManager(directory);
		await manager.install(customManifest("1.0.0", [{ id: "title", label: "Title", type: "text", required: true }]));
		const created = await manager.createRecord("project-tasks", workspace, { title: "Old record" });

		await manager.install(
			customManifest("1.1.0", [
				{ id: "title", label: "Title", type: "text", required: true },
				{
					id: "priority",
					label: "Priority",
					type: "select",
					required: true,
					options: ["low", "medium", "high"],
					default: "medium",
				},
			]),
		);
		const [migrated] = await manager.listRecords("project-tasks", workspace);
		assert.deepEqual(migrated?.values, { title: "Old record", priority: "medium" });
		assert.equal(migrated?.id, created.id, "the record id is preserved");

		// New writes must pick a declared option; the default is not silently substituted.
		await assert.rejects(
			() => manager.createRecord("project-tasks", workspace, { title: "New", priority: "urgent" }),
			(error: unknown) => error instanceof HttpError && error.statusCode === 400,
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("removing a field hides its value instead of failing the upgrade", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-remove-field-"));
	try {
		const workspace = randomUUID();
		const manager = new AppPluginManager(directory);
		await manager.install(
			customManifest("1.0.0", [
				{ id: "title", label: "Title", type: "text", required: true },
				{ id: "due", label: "Due", type: "date", required: false },
			]),
		);
		await manager.createRecord("project-tasks", workspace, { title: "Keep me", due: "2026-12-31" });

		await manager.install(customManifest("1.1.0", [{ id: "title", label: "Title", type: "text", required: true }]));
		const [record] = await manager.listRecords("project-tasks", workspace);
		assert.deepEqual(record?.values, { title: "Keep me" });
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("changing a field type is still rejected", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-type-change-"));
	try {
		const manager = new AppPluginManager(directory);
		await manager.install(customManifest("1.0.0", [{ id: "title", label: "Title", type: "text", required: true }]));
		await assert.rejects(
			() =>
				manager.install(customManifest("1.1.0", [{ id: "title", label: "Title", type: "number", required: true }])),
			(error: unknown) => error instanceof HttpError && error.statusCode === 409,
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("a select default must be one of its options", () => {
	assert.throws(
		() =>
			customManifest("1.0.0", [
				{ id: "priority", label: "Priority", type: "select", required: true, options: ["low"], default: "high" },
			]),
		HttpError,
	);
});

test("exports a plugin bundle and imports it into another workspace", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-bundle-"));
	try {
		const manager = new AppPluginManager(directory);
		const source = randomUUID();
		const target = randomUUID();
		await manager.install(manifest("1.0.0"));
		const record = await manager.createRecord("project-tasks", source, { title: "Ship phase 3" });

		const bundle = await manager.exportBundle("project-tasks", source);
		assert.equal(bundle.bundleVersion, 1);
		assert.equal(bundle.manifest.id, "project-tasks");
		assert.deepEqual(bundle.records, [record]);

		const first = await manager.importBundle(target, bundle);
		assert.equal(first.imported, 1);
		assert.equal(first.plugin.manifest.version, "1.0.0");
		assert.deepEqual(await manager.listRecords("project-tasks", target), [record]);

		// Importing the same bundle is idempotent instead of duplicating records.
		const again = await manager.importBundle(target, bundle);
		assert.equal(again.imported, 1);
		assert.equal((await manager.listRecords("project-tasks", target)).length, 1);

		// The source workspace is untouched.
		assert.deepEqual(await manager.listRecords("project-tasks", source), [record]);
		await assert.rejects(manager.importBundle(target, { bundleVersion: 2, manifest: {}, records: [] }), HttpError);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("records plugin lifecycle actions in an audit log", async () => {
	const directory = await mkdtemp(join(process.cwd(), ".app-plugin-test-audit-"));
	try {
		const manager = new AppPluginManager(directory);
		const workspace = randomUUID();
		await manager.install(manifest("1.0.0"));
		await manager.setEnabled("project-tasks", false);
		await manager.setEnabled("project-tasks", true);
		await manager.install(manifest("1.1.0", false, "Task title"));
		const record = await manager.createRecord("project-tasks", workspace, { title: "Audited" });
		const bundle = await manager.exportBundle("project-tasks", workspace);
		await manager.importBundle(workspace, bundle);
		await manager.remove("project-tasks");

		const entries = await manager.auditLog();
		assert.deepEqual(
			entries.map((entry) => entry.action),
			// Newest first. importBundle installs the bundled manifest, so it adds both entries.
			["remove", "import", "install", "export", "install", "enable", "disable", "install"],
		);
		for (const entry of entries) {
			assert.equal(entry.pluginId, "project-tasks");
			assert.ok(Date.parse(entry.timestamp) > 0);
		}
		assert.match(entries[1]?.detail ?? "", /1 record\(s\)/u);
		assert.equal((await manager.auditLog(2)).length, 2);
		assert.ok(record.id);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("plugin manifest validation rejects duplicate fields and unsupported properties", () => {
	const duplicateFields = JSON.stringify({
		...manifest("1.0.0"),
		fields: [
			{ id: "title", label: "A", type: "text", required: false },
			{ id: "title", label: "B", type: "text", required: false },
		],
	});
	assert.throws(() => parseAppPluginManifest(duplicateFields), HttpError);
	assert.throws(
		() => parseAppPluginManifest(JSON.stringify({ ...manifest("1.0.0"), script: "process.exit()" })),
		HttpError,
	);
});
