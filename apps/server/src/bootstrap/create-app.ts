import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServerConfig, NativeModelRuntime } from "@allweave/kernel-adapters";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { z } from "zod";
import { AgentService } from "../agent.ts";
import { AppPluginManager } from "../app-plugins.ts";
import { BrowserService } from "../browser.ts";
import { BrowserPolicy } from "../browser-policy.ts";
import { type AppConnection, McpApps } from "../marketplace/apps.ts";
import type { MarketFetch } from "../marketplace/network.ts";
import { PluginMarketplace } from "../marketplace/service.ts";
import { McpOAuthService } from "../mcp-oauth.ts";
import { McpTrustStore } from "../mcp-trust.ts";
import { KernelSessionStore } from "../persistence/kernel-session-store.ts";
import { ProviderManager } from "../providers.ts";
import { isTunnelRequest, RemoteAccess } from "../remote-access.ts";
import { HttpError, tokenMatches } from "../security.ts";
import { TerminalService } from "../sessions/terminal.ts";
import { StorageManager } from "../storage.ts";
import { ConsoleStore } from "../store.ts";
import { TaskRegistry } from "../tasks.ts";
import { registerAppPluginRoutes } from "../transport/http/app-plugins.routes.ts";
import { registerBrowserRoutes } from "../transport/http/browser.routes.ts";
import { registerMarketplaceRoutes } from "../transport/http/marketplace.routes.ts";
import { registerMcpRoutes } from "../transport/http/mcp.routes.ts";
import { registerProviderRoutes } from "../transport/http/providers.routes.ts";
import { registerResourceRoutes } from "../transport/http/resources.routes.ts";
import { authorizeSessionWorkspace, registerSessionRoutes } from "../transport/http/sessions.routes.ts";
import { registerWorkspaceRoutes } from "../transport/http/workspaces.routes.ts";
import { TunnelService } from "../tunnel/service.ts";
import { UpdateChecker } from "../update.ts";
import { KERNEL_VERSION } from "../version.ts";
import { WorkspaceEvents } from "../workspace-events.ts";
import { WorkspaceService } from "../workspaces/service.ts";

export interface AppOptions {
	directory: string;
	roots: string[];
	port: number;
	logger?: boolean;
	createGateway?: () => Promise<NativeModelRuntime> | NativeModelRuntime;
	marketplaceFetch?: MarketFetch;
	connectMcpApp?: (name: string, config: McpServerConfig) => Promise<AppConnection>;
}

/**
 * The composition root of the workbench: it builds the services, the Fastify
 * instance and the transport hooks, and registers the route modules.
 */
export async function createApp(options: AppOptions) {
	const desktop = process.env.ALLWEAVE_DESKTOP === "1";
	const desktopShutdownToken = process.env.ALLWEAVE_SHUTDOWN_TOKEN ?? "";
	const tunnel = new TunnelService({ directory: options.directory });
	await tunnel.load();
	const remote = await RemoteAccess.create({
		directory: options.directory,
		port: options.port,
		enabled: process.env.ALLWEAVE_REMOTE === "1",
		host: process.env.ALLWEAVE_HOST,
		password: process.env.ALLWEAVE_REMOTE_PASSWORD,
		publicUrl: process.env.ALLWEAVE_PUBLIC_URL,
		extraHosts: process.env.ALLWEAVE_REMOTE_HOSTS?.split(",")
			.map((entry) => entry.trim())
			.filter(Boolean),
		extraOrigins: process.env.ALLWEAVE_REMOTE_ORIGINS?.split(",")
			.map((entry) => entry.trim())
			.filter(Boolean),
		tunnelUrl: () => tunnel.status().url,
	});
	const allowedOrigins = new Set([...remote.allowedOrigins(), "http://127.0.0.1:5173"]);
	const allowedHosts = new Set([...remote.allowedHosts(), "127.0.0.1:5173"]);
	const store = new ConsoleStore(options.directory);
	const sessions = new KernelSessionStore(options.directory, store.db);
	const workspaces = new WorkspaceService({
		directory: options.directory,
		roots: options.roots,
		store,
	});
	const pluginWorkspace = await workspaces.initialize();
	sessions.reassignPluginDevelopmentSessions(pluginWorkspace.id);
	sessions.expireApprovals();
	// Bound the event log: keep recent history per session and drop very old rows.
	const retentionDays = Number(process.env.ALLWEAVE_EVENT_RETENTION_DAYS ?? 90);
	const keepPerSession = Number(process.env.ALLWEAVE_EVENT_KEEP_PER_SESSION ?? 20_000);
	const pruned = sessions.pruneEvents({
		...(Number.isFinite(retentionDays) && retentionDays > 0
			? { olderThan: new Date(Date.now() - retentionDays * 86_400_000).toISOString() }
			: {}),
		...(Number.isFinite(keepPerSession) && keepPerSession > 0 ? { keepLatestPerSession: keepPerSession } : {}),
	});
	const agentDirectory = resolve(process.env.ALLWEAVE_AGENT_DIR ?? join(options.directory, "agent"));
	const providers = new ProviderManager(agentDirectory);
	const browser = new BrowserService(await BrowserPolicy.load(join(options.directory, "browser-hosts.json")), [
		...allowedOrigins,
	]);
	const appPlugins = new AppPluginManager(options.directory);
	const mcpTrust = new McpTrustStore(options.directory);
	const marketplace = new PluginMarketplace(options.directory, agentDirectory, options.marketplaceFetch);
	const mcpApps = new McpApps({
		agentDirectory,
		trusted: (cwd) => mcpTrust.isTrustedSync(cwd),
		origins: [...allowedOrigins],
		connect: options.connectMcpApp,
	});
	const terminal = new TerminalService();
	const tasks = new TaskRegistry();
	const workspaceEvents = new WorkspaceEvents();
	const mcpOAuth = new McpOAuthService({ agentDirectory });
	const agents = new AgentService(store, options.directory, {
		gateway: options.createGateway,
		providers,
		agentDirectory,
		browser,
		appPlugins,
		mcpTrust,
		tasks,
		workspaceAccess: workspaces.access,
		sessionStore: sessions,
	});
	providers.setBeforeChange(() => agents.prepareForProviderChange());
	const storage = new StorageManager(options.directory, agentDirectory, sessions, agents);
	const app = Fastify({ logger: options.logger ?? true, bodyLimit: 2 * 1024 * 1024 });
	if (pruned > 0) app.log.info({ prunedEvents: pruned }, "Pruned old session events");
	app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_request, body, done) => {
		done(null, body);
	});
	await app.register(websocket, { options: { maxPayload: 4096 } });
	app.addHook("onRequest", async (request, reply) => {
		reply.header("X-Content-Type-Options", "nosniff");
		reply.header("Referrer-Policy", "no-referrer");
		reply.header("X-Frame-Options", request.url.split("?")[0] === "/mcp-app.html" ? "SAMEORIGIN" : "DENY");
		reply.header("Cache-Control", "no-store");
		const host = request.headers.host ?? "";
		if (!allowedHosts.has(host) && !remote.allowedHosts().includes(host)) {
			throw new HttpError(403, "Host is not allowed");
		}
		const origin = request.headers.origin;
		if (origin && !allowedOrigins.has(origin) && !remote.allowedOrigins().includes(origin)) {
			throw new HttpError(403, "Origin is not allowed");
		}
		const local = !isTunnelRequest(request) && remote.isTrustedLocal(request.ip);
		const health = request.url.split("?")[0] === "/api/health";
		const apiOrWebSocket = request.url.startsWith("/api/") || request.url.startsWith("/ws/");
		const authorized = !apiOrWebSocket || health || remote.authorize(request);
		if (!["GET", "HEAD"].includes(request.method) && !origin && !authorized) {
			throw new HttpError(403, "Origin is required");
		}
		if (request.url.startsWith("/ws/") && !origin && !authorized) {
			throw new HttpError(403, "WebSocket origin is required");
		}
		if (apiOrWebSocket) {
			if (!health && !authorized) throw new HttpError(401, "Remote access requires pairing");
			if (local) {
				const sameLocalOrigin = origin
					? allowedOrigins.has(origin)
					: request.headers["sec-fetch-site"] === "same-origin";
				if (!sameLocalOrigin) throw new HttpError(403, "A same-origin local request is required");
			}
			if (
				desktop &&
				request.url === "/api/desktop/shutdown" &&
				request.method === "POST" &&
				tokenMatches(
					typeof request.headers["x-allweave-shutdown-token"] === "string"
						? request.headers["x-allweave-shutdown-token"]
						: "",
					desktopShutdownToken,
				)
			)
				return;
		}
	});
	app.setErrorHandler((error, request, reply) => {
		const status =
			error instanceof HttpError
				? error.statusCode
				: error instanceof z.ZodError
					? 400
					: error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
						? error.statusCode
						: 500;
		if (status >= 500) request.log.error({ err: error }, "Console request failed");
		void reply.code(status).send({ error: error instanceof Error ? error.message : "Request failed" });
	});
	app.get("/api/health", async () => ({
		status: "ok",
		kernel: KERNEL_VERSION,
	}));
	app.get("/api/remote/status", async (request) => ({
		...remote.status(!isTunnelRequest(request) && remote.isTrustedLocal(request.ip)),
		tunnel: tunnel.status(),
	}));
	app.post("/api/remote/tunnel", async (request) => {
		const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body);
		return tunnel.setEnabled(enabled);
	});
	app.post("/api/remote/pair", async (request) => {
		const tunneled = tunnel.status();
		if (!remote.isEnabled() && !tunneled.enabled) throw new HttpError(409, "Remote access is not enabled");
		if (tunneled.enabled && tunneled.state !== "online") {
			throw new HttpError(409, "隧道尚未连接，请稍后重试");
		}
		const local = !isTunnelRequest(request) && remote.isTrustedLocal(request.ip);
		const pairing = remote.issuePairing();
		return {
			...pairing,
			link: `${remote.pairingBase()}/auth/connect/${pairing.code}`,
			username: remote.username,
			...(local ? { password: remote.status(true).password } : {}),
		};
	});
	app.get("/auth/connect/:code", async (request, reply) => {
		const { code } = request.params as { code?: string };
		const paired = remote.redeemPairing(code ?? "");
		if (!paired) {
			return reply
				.code(410)
				.type("text/html; charset=utf-8")
				.send(
					'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>配对链接已失效</title><body style="font-family:system-ui;padding:24px"><h1>配对链接已失效</h1><p>请在 Build 的“手机访问”中重新生成配对链接。</p></body>',
				);
		}
		remote.setSessionCookie(reply, remote.isSecureRequest(request));
		return reply.redirect("/");
	});
	if (desktop) {
		app.post("/api/desktop/shutdown", async () => {
			setTimeout(() => {
				void app.close().finally(() => process.exit(0));
			}, 100);
			return { shuttingDown: true };
		});
	}
	app.get("/api/settings", async () => ({
		mode: "local-single-user",
		roots: workspaces.rootsSnapshot(),
		kernel: { version: KERNEL_VERSION, integration: "in-process" },
		agentDirectory,
		credentialStorage: "auth.json and models.json in the workbench configuration directory",
		approvals: "Every command, file mutation and custom tool requires confirmation",
		isolation:
			"Authorized file APIs; approved commands run with host permissions. Code-mode scripts run in an in-process QuickJS sandbox.",
		authentication: "Server credentials and environment variables; never sent to the browser",
	}));
	registerProviderRoutes({ app, providers });
	const update = new UpdateChecker({
		directory: options.directory,
		currentVersion: process.env.ALLWEAVE_APP_VERSION,
		repo: process.env.ALLWEAVE_UPDATE_REPO,
	});
	registerResourceRoutes({ app, storage, agents, workspaces, agentDirectory, update });
	registerAppPluginRoutes({ app, appPlugins, agents, workspaces, pluginWorkspace });
	registerWorkspaceRoutes({ app, workspaces, agents, workspaceEvents });
	registerBrowserRoutes({ app, browser, agents });
	registerMcpRoutes({ app, mcpTrust, oauth: mcpOAuth, workspaces, agentDirectory });
	registerMarketplaceRoutes({ app, marketplace, apps: mcpApps, agents, workspaces });
	registerSessionRoutes({ app, agents, terminal, tasks, workspaces });
	// Re-authorize persisted workspaces on every session route, including WebSocket.
	app.addHook("preHandler", authorizeSessionWorkspace(agents, workspaces));
	const frontend = fileURLToPath(new URL("../../../web/dist/", import.meta.url));
	if (existsSync(frontend)) {
		await app.register(fastifyStatic, { root: frontend, wildcard: false });
		app.setNotFoundHandler((request, reply) => {
			if (request.url.startsWith("/api/") || request.url.startsWith("/ws/"))
				return reply.code(404).send({ error: "Not found" });
			return reply.sendFile("index.html");
		});
	}
	app.addHook("onClose", async () => {
		await mcpApps.close();
		await agents.close();
		await providers.close();
		workspaceEvents.closeAll();
		sessions.close();
		store.close();
	});
	return { app, remote, tunnel };
}

/** Authorized workspace roots of the workbench. */
export function configuredRoots(fallback: string): string[] {
	return process.env.ALLWEAVE_ROOTS?.split(delimiter).filter(Boolean) ?? [fallback];
}
