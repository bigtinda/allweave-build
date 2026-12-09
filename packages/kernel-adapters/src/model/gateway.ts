import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import {
	type NativeImage,
	type NativeMessage,
	NativeModelError,
	type NativeModelEvent,
	type NativeModelGateway,
	type NativeModelRequest,
	type NativeTool,
} from "@allweave/kernel";
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	Context,
	ImageContent,
	JsonObject,
	Model,
	Tool as ModelTool,
	ToolCall as ModelToolCall,
	SimpleStreamOptions,
} from "@allweave/model";
import type { ModelOption } from "@allweave/protocol";
import { Type } from "typebox";
import { toModelError } from "./errors.ts";

export type ModelThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const DEFAULT_MAX_IMAGE_BASE64_BYTES = 4.5 * 1024 * 1024;
const DEFAULT_MAX_REQUEST_BYTES = 32 * 1024 * 1024;

function limitError(message: string): NativeModelError {
	return new NativeModelError(message, { kind: "provider", retryable: false, status: 413 });
}

async function imageContent(image: NativeImage, cwd: string | undefined): Promise<ImageContent> {
	if (image.data) return { type: "image", data: image.data, mimeType: image.mimeType };
	if (!image.path || !cwd) throw limitError(`图片 ${JSON.stringify(image.name)} 缺少可读取的文件路径`);
	const root = resolve(cwd);
	const target = resolve(root, image.path);
	const path = relative(root, target);
	if (!path || path.startsWith("..") || isAbsolute(path))
		throw limitError(`图片 ${JSON.stringify(image.name)} 的路径无效`);
	const data = await readFile(target).catch(() => undefined);
	if (!data) throw limitError(`图片 ${JSON.stringify(image.name)} 已不存在，请重新添加`);
	return { type: "image", data: data.toString("base64"), mimeType: image.mimeType };
}

/** Minimal model runtime surface implemented by ProviderManager.runtime(). */
export interface NativeModelRuntime {
	getModel(provider: string, modelId: string): Model<Api> | undefined;
	getModels(provider?: string): readonly Model<Api>[];
	streamSimple(model: Model<Api>, context: Context, options?: SimpleStreamOptions): AssistantMessageEventStream;
}

export interface GatewayUsage {
	input: number;
	output: number;
	cacheRead?: number;
	cacheWrite?: number;
	total: number;
	cost?: number;
}

function addOptional(current: number | undefined, next: number | undefined): number | undefined {
	if (current === undefined) return next;
	if (next === undefined) return current;
	return current + next;
}

async function toModelMessage(
	message: NativeMessage,
	cwd: string | undefined,
	supportsImages: boolean,
): Promise<{ message: Context["messages"][number]; images: ImageContent[] }> {
	if (message.role === "tool") {
		const images = message.images?.length
			? supportsImages
				? await Promise.all(message.images.map((image) => imageContent(image, cwd)))
				: []
			: [];
		const omitted = (message.images?.length ?? 0) - images.length;
		const text = omitted > 0 ? `${message.text}\n[图片已省略：当前模型不支持图片输入]` : message.text;
		return {
			message: {
				role: "toolResult",
				toolCallId: message.toolCallId ?? "",
				toolName: message.toolName ?? "tool",
				content: [{ type: "text", text }, ...images],
				isError: message.isError === true,
				timestamp: message.timestamp,
			},
			images,
		};
	}
	if (!message.images?.length)
		return { message: { role: "user", content: message.text, timestamp: message.timestamp }, images: [] };
	const content: Array<{ type: "text"; text: string } | ImageContent> = [];
	if (message.text) content.push({ type: "text", text: message.text });
	const images = await Promise.all(message.images.map((image) => imageContent(image, cwd)));
	content.push(...images);
	return { message: { role: "user", content, timestamp: message.timestamp }, images };
}

function toModelTool(tool: NativeTool): ModelTool {
	return {
		name: tool.name,
		description: tool.description,
		parameters: Type.Unsafe(tool.parameters),
	};
}

function toolCall(call: ModelToolCall): { id: string; name: string; input: Record<string, unknown> } {
	return {
		id: call.id,
		name: call.name,
		input: (call.arguments ?? {}) as Record<string, unknown>,
	};
}

export class ModelGateway implements NativeModelGateway {
	private readonly runtime: NativeModelRuntime;
	private readonly model: Model<Api>;
	private readonly thinkingLevel: ModelThinkingLevel;
	private readonly sessionId: string | undefined;
	private readonly cwd: string | undefined;
	private usage: GatewayUsage | undefined;
	private requestUsage: GatewayUsage | undefined;

	constructor(
		runtime: NativeModelRuntime,
		model: Model<Api>,
		thinkingLevel: ModelThinkingLevel,
		sessionId?: string,
		cwd?: string,
	) {
		this.runtime = runtime;
		this.model = model;
		this.thinkingLevel = thinkingLevel;
		this.sessionId = sessionId;
		this.cwd = cwd;
	}

	lastUsage(): GatewayUsage | undefined {
		return this.usage;
	}

	/** Usage of the most recent request only, not the accumulated run. */
	lastRequestUsage(): GatewayUsage | undefined {
		return this.requestUsage;
	}

	private addUsage(usage: GatewayUsage): void {
		this.usage = {
			input: (this.usage?.input ?? 0) + usage.input,
			output: (this.usage?.output ?? 0) + usage.output,
			cacheRead: addOptional(this.usage?.cacheRead, usage.cacheRead),
			cacheWrite: addOptional(this.usage?.cacheWrite, usage.cacheWrite),
			total: (this.usage?.total ?? 0) + usage.total,
			cost: addOptional(this.usage?.cost, usage.cost),
		};
	}

	async summarize(messages: NativeMessage[], signal: AbortSignal): Promise<string> {
		const transcript = messages
			.map(
				(message) =>
					`${message.role}: ${message.text}${message.toolCalls ? ` ${JSON.stringify(message.toolCalls)}` : ""}`,
			)
			.join(String.fromCharCode(10, 10));
		let text = "";
		for await (const event of this.stream({
			system:
				"Summarize the earlier conversation for continuity. Keep decisions, files, commands and unresolved work. Be concise.",
			messages: [{ role: "user", text: transcript, timestamp: Date.now() }],
			tools: [],
			signal,
		})) {
			if (event.type === "text") text += event.delta;
		}
		return text.trim();
	}

	async *stream(request: NativeModelRequest): AsyncIterable<NativeModelEvent> {
		const built: Array<{ message: Context["messages"][number]; images: ImageContent[] }> = [];
		for (const message of request.messages) {
			if (message.role === "assistant") {
				built.push({
					message: {
						role: "assistant" as const,
						content: [
							...(message.thinking ? [{ type: "thinking" as const, thinking: message.thinking }] : []),
							...(message.text ? [{ type: "text" as const, text: message.text }] : []),
							...(message.toolCalls ?? []).map((call) => ({
								type: "toolCall" as const,
								id: call.id,
								name: call.name,
								arguments: call.input as JsonObject,
							})),
						],
						api: this.model.api,
						provider: this.model.provider,
						model: this.model.id,
						usage: {
							input: 0,
							output: 0,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 0,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
						stopReason: "stop" as const,
						timestamp: message.timestamp,
					},
					images: [],
				});
			} else built.push(await toModelMessage(message, this.cwd, this.model.input?.includes("image") === true));
		}
		const messages = built.map((item) => item.message);
		const tools = request.tools.map(toModelTool);
		const limits = this.model.inputLimits;
		const imageLimits = limits?.images;
		const maxPerMessage = imageLimits?.maxPerMessage;
		const maxPerRequest = imageLimits?.maxPerRequest;
		const maxImageBytes = imageLimits?.resize?.maxBytes ?? DEFAULT_MAX_IMAGE_BASE64_BYTES;
		let imageCount = 0;
		for (const item of built) {
			imageCount += item.images.length;
			if (maxPerMessage && item.images.length > maxPerMessage)
				throw limitError(`当前模型每条消息最多接受 ${maxPerMessage} 张图片`);
			for (const image of item.images) {
				if (image.data.length > maxImageBytes)
					throw limitError(`图片过大，当前模型限制单张图片不超过 ${Math.floor(maxImageBytes / 1024 / 1024)} MB`);
			}
		}
		if (imageCount && this.model.input && !this.model.input.includes("image"))
			throw limitError("当前模型不支持图片输入");
		if (maxPerRequest && imageCount > maxPerRequest)
			throw limitError(`当前模型每次请求最多接受 ${maxPerRequest} 张图片`);
		const requestBytes = Buffer.byteLength(JSON.stringify({ systemPrompt: request.system, messages, tools }));
		const maxRequestBytes = limits?.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
		if (requestBytes > maxRequestBytes)
			throw limitError(
				`请求体积 ${(requestBytes / 1024 / 1024).toFixed(1)} MB 超过当前模型上限 ${(maxRequestBytes / 1024 / 1024).toFixed(1)} MB`,
			);
		const stream = this.runtime.streamSimple(
			this.model,
			{ systemPrompt: request.system, messages, tools },
			{
				signal: request.signal,
				sessionId: this.sessionId,
				...(tools.length === 0 ? { toolChoice: "none" as const } : {}),
				reasoning: this.thinkingLevel === "off" ? undefined : this.thinkingLevel,
			},
		);
		let final: AssistantMessage | undefined;
		try {
			for await (const event of stream) {
				if (event.type === "text_delta") {
					yield { type: "text", delta: event.delta };
				} else if (event.type === "thinking_delta") {
					yield { type: "thinking", delta: event.delta };
				} else if (event.type === "done") {
					final = event.message;
				} else if (event.type === "error") {
					throw toModelError(new Error(event.error.errorMessage ?? "模型请求失败"), request.signal);
				}
			}
		} catch (error) {
			throw toModelError(error, request.signal);
		}
		if (!final) throw toModelError(new Error("模型请求没有返回结果"), request.signal);
		if (final.stopReason === "error" && final.errorMessage) {
			throw toModelError(new Error(final.errorMessage), request.signal);
		}
		const requestUsage = {
			input: final.usage.input,
			output: final.usage.output,
			cacheRead: final.usage.cacheRead,
			cacheWrite: final.usage.cacheWrite,
			total: final.usage.totalTokens,
			cost: final.usage.cost?.total,
		};
		this.requestUsage = requestUsage;
		this.addUsage(requestUsage);
		yield {
			type: "done",
			result: {
				text: final.content
					.filter((block) => block.type === "text")
					.map((block) => block.text)
					.join(""),
				thinking: final.content
					.filter((block) => block.type === "thinking")
					.map((block) => block.thinking)
					.join(""),
				toolCalls: final.content.filter((block) => block.type === "toolCall").map((block) => toolCall(block)),
				stopReason:
					final.stopReason === "toolUse"
						? "toolUse"
						: final.stopReason === "length"
							? "length"
							: final.stopReason === "error" || final.stopReason === "aborted"
								? final.stopReason
								: "stop",
				usage: this.usage && {
					input: this.usage.input,
					output: this.usage.output,
					cacheRead: this.usage.cacheRead,
					cacheWrite: this.usage.cacheWrite,
					total: this.usage.total,
					cost: this.usage.cost,
				},
			},
		};
	}
}

export function modelOption(model: Model<Api>): ModelOption {
	return {
		id: model.id,
		provider: model.provider,
		name: model.name,
		reasoning: model.reasoning,
		contextWindow: model.contextWindow,
		image: model.input?.includes("image") === true,
		available: true,
	};
}
