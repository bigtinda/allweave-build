import {
	Client,
	ClientCredentialsProvider,
	type OAuthClientProvider,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { McpServerConfig } from "./config.ts";
import type {
	McpCallResult,
	McpContentBlock,
	McpPromptInfo,
	McpPromptResult,
	McpResourceInfo,
	McpToolClient,
	McpToolInfo,
} from "./tools.ts";

class OfficialMcpClient implements McpToolClient {
	private readonly client: Client;

	constructor(client: Client) {
		this.client = client;
	}

	async listTools(): Promise<McpToolInfo[]> {
		const result = await this.client.listTools();
		return result.tools.map((tool) => ({
			name: tool.name,
			_meta: tool._meta,
			title: tool.title,
			description: tool.description,
			inputSchema: {
				type: tool.inputSchema.type,
				properties: tool.inputSchema.properties,
				required: tool.inputSchema.required,
			},
			annotations: tool.annotations ? { readOnlyHint: tool.annotations.readOnlyHint } : undefined,
		}));
	}

	async callTool(
		name: string,
		input: Record<string, unknown>,
		options: { signal?: AbortSignal } = {},
	): Promise<McpCallResult> {
		const result = await this.client.callTool({ name, arguments: input }, { signal: options.signal });
		return {
			content: result.content,
			structuredContent: result.structuredContent,
			isError: result.isError,
		};
	}

	async listResources(): Promise<McpResourceInfo[]> {
		const result = await this.client.listResources();
		return result.resources.map((resource) => ({
			uri: resource.uri,
			name: resource.name,
			description: resource.description,
			mimeType: resource.mimeType,
		}));
	}

	async readResource(uri: string): Promise<{ contents: McpContentBlock[] }> {
		const result = await this.client.readResource({ uri });
		return {
			contents: result.contents.map((content) => ({
				type: "resource",
				text: "text" in content ? content.text : undefined,
				mimeType: content.mimeType,
			})),
		};
	}

	async listPrompts(): Promise<McpPromptInfo[]> {
		const result = await this.client.listPrompts();
		return result.prompts.map((prompt) => ({
			name: prompt.name,
			description: prompt.description,
			arguments: prompt.arguments?.map((argument) => ({
				name: argument.name,
				description: argument.description,
				required: argument.required,
			})),
		}));
	}

	async getPrompt(name: string, args: Record<string, string>): Promise<McpPromptResult> {
		const result = await this.client.getPrompt({ name, arguments: args });
		return {
			description: result.description,
			messages: result.messages.map((message) => {
				const block = message.content;
				return {
					role: message.role,
					text: block.type === "text" ? block.text : undefined,
					mimeType: "mimeType" in block ? block.mimeType : undefined,
				};
			}),
		};
	}
}

function transportFor(
	config: McpServerConfig,
	oauthProvider?: OAuthClientProvider,
): StdioClientTransport | StreamableHTTPClientTransport {
	if (config.url) {
		const headers = { ...config.headers };
		if (config.auth?.type === "bearer" && !headers.Authorization) {
			headers.Authorization = `Bearer ${config.auth.token}`;
		}
		const authProvider =
			oauthProvider ??
			(config.auth?.type === "oauth" && config.auth.grant === "client_credentials"
				? new ClientCredentialsProvider({
						clientId: config.auth.clientId,
						clientSecret: config.auth.clientSecret,
						scope: config.auth.scope,
						expectedIssuer: config.auth.issuer,
					})
				: undefined);
		return new StreamableHTTPClientTransport(new URL(config.url), {
			requestInit: Object.keys(headers).length ? { headers } : undefined,
			authProvider,
		});
	}
	if (!config.command) throw new Error("MCP server command or url is required");
	return new StdioClientTransport({
		command: config.command,
		args: config.args,
		cwd: config.cwd,
		env: config.env,
		stderr: "ignore",
	});
}

/** Connects a configured server through the official MCP client. */
export async function connectOfficialServer(
	name: string,
	config: McpServerConfig,
	oauthProvider?: OAuthClientProvider,
	options: { apps?: boolean } = {},
) {
	const client = new Client(
		{ name: "allweave", version: "1.2.1" },
		options.apps
			? {
					capabilities: {
						experimental: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
					},
				}
			: undefined,
	);
	await client.connect(transportFor(config, oauthProvider));
	return {
		name,
		client: new OfficialMcpClient(client),
		protocolClient: client,
		close: () => client.close(),
	};
}
