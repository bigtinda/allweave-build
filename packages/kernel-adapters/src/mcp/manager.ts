import type { NativeTool } from "@allweave/kernel";
import type { OAuthClientProvider } from "@modelcontextprotocol/client";
import type { McpServerConfig } from "./config.ts";
import { connectOfficialServer } from "./official.ts";
import { createMcpCapabilityTools, createMcpNativeTools, type McpToolClient } from "./tools.ts";

interface Connection {
	name: string;
	client: McpToolClient;
	close(): Promise<void>;
}

export interface McpManagerOptions {
	servers: Map<string, McpServerConfig>;
	/** Test seam; production connects real stdio/HTTP transports. */
	connect?: (name: string, config: McpServerConfig) => Promise<Connection>;
	/** Provider for authorization-code servers; tokens are read from disk. */
	oauthProvider?: (name: string, config: McpServerConfig) => unknown;
}

export interface McpManager {
	tools: NativeTool[];
	diagnostics: string[];
	/** Reconnect a server now; returns false when the server is not configured. */
	reconnect(name: string): Promise<boolean>;
	close(): Promise<void>;
}

/** A dropped stdio/session transport can be re-established; auth and schema errors cannot. */
function isReconnectable(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	if (/unauthori[sz]ed|forbidden|401|403|invalid_client|invalid_grant/iu.test(message)) return false;
	return /closed|disconnect|not connected|transport|session|EPIPE|ECONNRESET|ECONNREFUSED|socket/iu.test(message);
}

/** One server, connected lazily and reconnected after a transport failure. */
class ServerConnection {
	readonly name: string;
	private readonly config: McpServerConfig;
	private readonly connect: (name: string, config: McpServerConfig) => Promise<Connection>;
	private current?: Connection;
	private connecting?: Promise<Connection>;
	reconnects = 0;
	lastError?: string;

	constructor(
		name: string,
		config: McpServerConfig,
		connect: (name: string, config: McpServerConfig) => Promise<Connection>,
	) {
		this.name = name;
		this.config = config;
		this.connect = connect;
	}

	/** Open the connection once; concurrent callers share the same attempt. */
	async ensure(): Promise<Connection> {
		if (this.current) return this.current;
		if (this.connecting) return this.connecting;
		this.connecting = (async () => {
			try {
				const connection = await this.connect(this.name, this.config);
				this.current = connection;
				return connection;
			} finally {
				this.connecting = undefined;
			}
		})();
		return this.connecting;
	}

	async drop(): Promise<void> {
		const current = this.current;
		this.current = undefined;
		await current?.close().catch(() => {});
	}

	async reconnect(): Promise<Connection> {
		await this.drop();
		this.reconnects += 1;
		return this.ensure();
	}

	client(): McpToolClient {
		/** Run an operation against the live connection, reconnecting once on a transport error. */
		const withRetry = async <T>(operation: (client: McpToolClient) => Promise<T>): Promise<T> => {
			const connection = await this.ensure();
			try {
				return await operation(connection.client);
			} catch (error) {
				if (!isReconnectable(error)) throw error;
				this.lastError = error instanceof Error ? error.message : String(error);
				const retried = await this.reconnect();
				return operation(retried.client);
			}
		};
		return {
			listTools: () => withRetry((client) => client.listTools()),
			callTool: (name, input, options) => {
				if (options?.signal?.aborted) return Promise.reject(new Error("aborted"));
				return withRetry((client) => client.callTool(name, input, options));
			},
			listResources: () =>
				withRetry((client) => {
					if (!client.listResources) throw new Error("resources are not supported by this server");
					return client.listResources();
				}),
			readResource: (uri) =>
				withRetry((client) => {
					if (!client.readResource) throw new Error("resources are not supported by this server");
					return client.readResource(uri);
				}),
			listPrompts: () =>
				withRetry((client) => {
					if (!client.listPrompts) throw new Error("prompts are not supported by this server");
					return client.listPrompts();
				}),
			getPrompt: (name, args) =>
				withRetry((client) => {
					if (!client.getPrompt) throw new Error("prompts are not supported by this server");
					return client.getPrompt(name, args);
				}),
		};
	}
}

/** Connects configured MCP servers concurrently; one failure does not hide the others. */
export async function createMcpManager(options: McpManagerOptions): Promise<McpManager> {
	const connect =
		options.connect ??
		((name: string, config: McpServerConfig) =>
			connectOfficialServer(name, config, options.oauthProvider?.(name, config) as OAuthClientProvider | undefined));
	const servers = new Map(
		[...options.servers].map(([name, config]) => [name, new ServerConnection(name, config, connect)] as const),
	);
	const diagnostics: string[] = [];
	const tools = (
		await Promise.all(
			[...servers].map(async ([name, server]) => {
				try {
					const client = server.client();
					// listTools also establishes the connection, so a bad server is reported now.
					const tools = (await createMcpNativeTools(client, { prefix: `mcp__${name}__` })).map((tool) => ({
						...tool,
						description: `[${name}] ${tool.description}`,
					}));
					// Probe the optional capabilities; unsupported servers answer with an error.
					const resources = await client.listResources?.().then(
						() => true,
						() => false,
					);
					const prompts = await client.listPrompts?.().then(
						() => true,
						() => false,
					);
					const capabilityTools = await createMcpCapabilityTools(client, {
						prefix: `mcp__${name}__`,
						resources: resources === true,
						prompts: prompts === true,
					});
					return [
						...tools,
						...capabilityTools.map((tool) => ({
							...tool,
							description: `[${name}] ${tool.description}`,
						})),
					];
				} catch (error) {
					diagnostics.push(`mcp server "${name}": ${error instanceof Error ? error.message : String(error)}`);
					return [];
				}
			}),
		)
	).flat();
	const reconnected = [...servers.values()].filter((server) => server.reconnects > 0);
	for (const server of reconnected) {
		diagnostics.push(`mcp server "${server.name}": reconnected ${server.reconnects} time(s)`);
		if (server.lastError) diagnostics.push(`mcp server "${server.name}": last error: ${server.lastError}`);
	}
	return {
		tools,
		diagnostics,
		reconnect: async (name) => {
			const server = servers.get(name);
			if (!server) return false;
			await server.reconnect();
			return true;
		},
		close: async () => {
			await Promise.all([...servers.values()].map((server) => server.drop()));
		},
	};
}
