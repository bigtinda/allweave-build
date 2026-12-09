import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@allweave/model/compat";
import type { SessionDetail, Workspace } from "../../shared/src/protocol.ts";
import { createApp } from "../src/bootstrap/create-app.ts";
import { wireSnapshot } from "../src/transport/websocket/session-stream.ts";
import { createHarness, nativeGateway } from "./faux-native.ts";

const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=",
	"base64",
);

async function waitFor(predicate: () => boolean | Promise<boolean>): Promise<void> {
	const deadline = Date.now() + 10_000;
	while (!(await predicate())) {
		if (Date.now() > deadline) throw new Error("Timed out waiting for the session");
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

test("uploads text and images to the workspace and keeps image bytes out of the projection", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-attachments-"));
	const root = join(directory, "project");
	const data = join(directory, "data");
	const agentDir = join(directory, "agent");
	await mkdir(root);
	await mkdir(agentDir);
	const originalAgentDir = process.env.ALLWEAVE_AGENT_DIR;
	process.env.ALLWEAVE_AGENT_DIR = agentDir;
	const harness = await createHarness({ models: [{ id: "faux-1" }] });
	const { app } = await createApp({
		directory: data,
		roots: [root],
		port: 8787,
		logger: false,
		createGateway: () => nativeGateway(harness),
	});
	const headers = { host: "127.0.0.1:8787", origin: "http://127.0.0.1:5173" };
	const request = (method: "GET" | "POST", url: string, payload?: unknown) =>
		app.inject({ method, url, headers, payload: payload as Record<string, unknown> | undefined });
	try {
		const workspace = (await request("GET", "/api/workspaces"))
			.json<Workspace[]>()
			.find((item) => item.path === root);
		assert.ok(workspace);
		const session = (
			await request("POST", "/api/sessions", { workspaceId: workspace.id, title: "attachments" })
		).json<SessionDetail>();

		// 3 MB exceeds the global 2 MB body limit, proving the upload route has its own budget.
		const text = await app.inject({
			method: "POST",
			url: `/api/sessions/${session.id}/attachments?name=notes.txt&kind=text`,
			headers: { ...headers, "content-type": "application/octet-stream" },
			payload: Buffer.alloc(3 * 1024 * 1024, "a"),
		});
		assert.equal(text.statusCode, 200, text.body);
		const savedText = text.json<{ name: string; path: string; size: number }>();
		assert.match(savedText.path, new RegExp(`^\\.attachments/${session.id}/`));
		assert.equal((await stat(join(root, savedText.path))).size, savedText.size);

		const uploaded = await app.inject({
			method: "POST",
			url: `/api/sessions/${session.id}/attachments?name=pixel.png&kind=image`,
			headers: { ...headers, "content-type": "application/octet-stream" },
			payload: png,
		});
		assert.equal(uploaded.statusCode, 200, uploaded.body);
		const savedImage = uploaded.json<{ name: string; path: string; mimeType: string }>();
		assert.equal(savedImage.mimeType, "image/png");

		harness.setResponses([fauxAssistantMessage("done")]);
		const sent = await request("POST", `/api/sessions/${session.id}/messages`, {
			text: "review these files",
			images: [{ name: savedImage.name, mimeType: savedImage.mimeType, path: savedImage.path }],
			references: [savedText.path],
		});
		assert.equal(sent.statusCode, 202, sent.body);
		await waitFor(() =>
			request("GET", `/api/sessions/${session.id}`).then((result) => {
				const detail = result.json<SessionDetail>();
				return detail.status === "idle" && detail.messages.some((message) => message.role === "assistant");
			}),
		);

		const detail = (await request("GET", `/api/sessions/${session.id}`)).json<SessionDetail>();
		const user = detail.messages.find((message) => message.role === "user");
		assert.deepEqual(user?.images, [{ name: "pixel.png", mimeType: "image/png", path: savedImage.path }]);
		assert.equal(user?.input?.references?.includes(savedText.path), true);

		const stripped = wireSnapshot(detail);
		assert.ok(stripped.messages.every((message) => !message.images?.some((image) => image.data !== undefined)));

		const image = await app.inject({
			method: "GET",
			url: `/api/sessions/${session.id}/images?path=${encodeURIComponent(savedImage.path)}`,
			headers,
		});
		assert.equal(image.statusCode, 200);
		assert.equal(image.headers["content-type"], "image/png");
		assert.deepEqual(image.rawPayload, png);
	} finally {
		await app.close();
		harness.cleanup();
		if (originalAgentDir === undefined) delete process.env.ALLWEAVE_AGENT_DIR;
		else process.env.ALLWEAVE_AGENT_DIR = originalAgentDir;
		await rm(directory, { recursive: true, force: true });
	}
});
