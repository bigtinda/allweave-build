import type { NativeImage, NativeTool, NativeToolResult } from "@allweave/kernel";

export interface McpToolInfo {
	name: string;
	_meta?: Record<string, unknown>;
	title?: string;
	description?: string;
	inputSchema?: { type?: string; properties?: Record<string, unknown>; required?: string[] };
	annotations?: { readOnlyHint?: boolean };
}

export interface McpContentBlock {
	type?: string;
	text?: string;
	data?: string;
	mimeType?: string;
}

export interface McpCallResult {
	content?: McpContentBlock[];
	structuredContent?: unknown;
	isError?: boolean;
}

export interface McpResourceInfo {
	uri: string;
	name?: string;
	description?: string;
	mimeType?: string;
}

export interface McpPromptInfo {
	name: string;
	description?: string;
	arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

export interface McpPromptResult {
	description?: string;
	messages?: Array<{ role?: string; text?: string; resourceUri?: string; data?: string; mimeType?: string }>;
}

/** Structural subset of the MCP client used by the manager. */
export interface McpToolClient {
	listTools(): Promise<McpToolInfo[]>;
	callTool(name: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<McpCallResult>;
	/** Optional server capabilities; absent clients simply expose no such tools. */
	listResources?(): Promise<McpResourceInfo[]>;
	readResource?(uri: string): Promise<{ contents: McpContentBlock[] }>;
	listPrompts?(): Promise<McpPromptInfo[]>;
	getPrompt?(name: string, args: Record<string, string>): Promise<McpPromptResult>;
}

function toolName(name: string, prefix: string): string {
	return `${prefix}${name}`.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 64);
}

function resultText(result: McpCallResult): string {
	const parts: string[] = [];
	for (const block of result.content ?? []) {
		if (block.type === "text" && block.text) parts.push(block.text);
		else if (block.type === "image") parts.push(`[image ${block.mimeType ?? "unknown"}]`);
		else if (block.type) parts.push(`[${block.type}]`);
	}
	if (result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
	return parts.join("\n");
}

function resultImages(result: McpCallResult, tool: string): NativeImage[] {
	return (result.content ?? []).flatMap((block, index) =>
		block.type === "image" && block.data
			? [{ name: `${tool}-${index + 1}`, mimeType: block.mimeType ?? "image/png", data: block.data }]
			: [],
	);
}

/**
 * Read-only resource and prompt tools. They are only created when the server
 * answered a list call, so a server without those capabilities stays quiet.
 */
export async function createMcpCapabilityTools(
	client: McpToolClient,
	options: { prefix?: string; resources: boolean; prompts: boolean },
): Promise<NativeTool[]> {
	const prefix = options.prefix ?? "mcp_";
	const tools: NativeTool[] = [];
	if (options.resources) {
		tools.push(
			{
				name: toolName("resources_list", prefix),
				description: "List the resources this MCP server exposes.",
				parameters: { type: "object", properties: {}, additionalProperties: false },
				readOnly: true,
				execute: async (): Promise<NativeToolResult> => {
					const resources = (await client.listResources?.()) ?? [];
					return { content: JSON.stringify(resources, null, 2) };
				},
			},
			{
				name: toolName("resources_read", prefix),
				description: "Read one MCP resource by URI.",
				parameters: {
					type: "object",
					properties: { uri: { type: "string", description: "Resource URI" } },
					required: ["uri"],
					additionalProperties: false,
				},
				readOnly: true,
				execute: async (input): Promise<NativeToolResult> => {
					const uri = typeof input.uri === "string" ? input.uri : "";
					if (!uri) return { content: "uri is required", isError: true };
					const result = (await client.readResource?.(uri)) ?? { contents: [] };
					return { content: resultText({ content: result.contents }) };
				},
			},
		);
	}
	if (options.prompts) {
		tools.push(
			{
				name: toolName("prompts_list", prefix),
				description: "List the prompts this MCP server exposes.",
				parameters: { type: "object", properties: {}, additionalProperties: false },
				readOnly: true,
				execute: async (): Promise<NativeToolResult> => {
					const prompts = (await client.listPrompts?.()) ?? [];
					return { content: JSON.stringify(prompts, null, 2) };
				},
			},
			{
				name: toolName("prompts_get", prefix),
				description: "Render one MCP prompt with string arguments.",
				parameters: {
					type: "object",
					properties: {
						name: { type: "string" },
						arguments: { type: "object", additionalProperties: { type: "string" } },
					},
					required: ["name"],
					additionalProperties: false,
				},
				readOnly: true,
				execute: async (input): Promise<NativeToolResult> => {
					const name = typeof input.name === "string" ? input.name : "";
					if (!name) return { content: "name is required", isError: true };
					const args: Record<string, string> = {};
					if (typeof input.arguments === "object" && input.arguments !== null) {
						for (const [key, value] of Object.entries(input.arguments as Record<string, unknown>)) {
							if (typeof value === "string") args[key] = value;
						}
					}
					const result = (await client.getPrompt?.(name, args)) ?? {};
					const text = (result.messages ?? [])
						.map((message) =>
							message.text
								? `${message.role ?? "user"}: ${message.text}`
								: `[${message.mimeType ?? "resource"}]`,
						)
						.join("\n");
					return { content: result.description ? `${result.description}\n\n${text}` : text };
				},
			},
		);
	}
	return tools;
}

/** Converts an already-connected MCP client into native tools. */
export async function createMcpNativeTools(
	client: McpToolClient,
	options: { prefix?: string } = {},
): Promise<NativeTool[]> {
	const tools = await client.listTools();
	return tools
		.filter((tool) => {
			const ui = tool._meta?.ui;
			const visibility = ui && typeof ui === "object" && "visibility" in ui ? ui.visibility : undefined;
			return !Array.isArray(visibility) || visibility.includes("model");
		})
		.map((tool) => ({
			name: toolName(tool.name, options.prefix ?? "mcp_"),
			description: tool.description ?? tool.title ?? tool.name,
			parameters: {
				type: "object",
				properties: tool.inputSchema?.properties ?? {},
				required: tool.inputSchema?.required ?? [],
				additionalProperties: true,
			},
			// Never trust an external server's self-declared read-only hint. MCP tools
			// always go through the approval path; the hint is display metadata only.
			readOnly: false,
			execute: async (input, context): Promise<NativeToolResult> => {
				const result = await client.callTool(tool.name, input, { signal: context.signal });
				const images = resultImages(result, tool.name);
				return {
					content: resultText(result),
					isError: result.isError === true,
					...(images.length ? { images } : {}),
				};
			},
		}));
}
