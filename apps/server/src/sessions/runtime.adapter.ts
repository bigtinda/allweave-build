import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionRegistry, NativeImage } from "@allweave/kernel";
import type { NativeModelRuntime } from "@allweave/kernel-adapters";
import type {
	AccessMode,
	ApprovalHunk,
	ChatMessage,
	ModelOption,
	Resources,
	SessionDetail,
	ThinkingLevel,
	Workspace,
} from "../../../shared/src/protocol.ts";
import type { AppPluginManager } from "../app-plugins.ts";
import type { BrowserService } from "../browser.ts";
import { HttpError } from "../security.ts";
import type { TaskRegistry } from "../tasks.ts";
import type { WorkspaceTools } from "../workspaces/workspace-access.ts";
import { NativeAgentRuntime } from "./native-runtime.ts";
import type { RuntimeEvent } from "./runtime-events.ts";
import type { ApprovalDecision } from "./tool-authorization.ts";

/** Token usage of a runtime, shaped like the persisted session projection. */
export type RuntimeUsage = NonNullable<SessionDetail["tokens"]>;

/** Outcome of a branch or rewind inside the session. */
export interface BranchOutcome {
	editorText?: string;
	/** Tool call ids that remain part of the selected branch. */
	toolIds: string[];
	usage: RuntimeUsage;
}

/** Model selection details owned by the runtime. */
export interface RuntimeModel {
	id: string;
	provider: string;
	name: string;
	reasoning: boolean;
	contextWindow?: number;
}

/** Project defaults used to preselect a model. */
export interface ProjectModelDefaults {
	provider?: string;
	modelId?: string;
	thinkingLevel(provider: string, modelId: string): ThinkingLevel | undefined;
	defaultThinkingLevel(): ThinkingLevel | undefined;
}

/** The workbench view of a live agent runtime. */
export interface AgentRuntime {
	/** Native sessions persist in the kernel store, not a JSONL transcript. */
	readonly sessionFile: string | undefined;
	/** The runtime applies access-mode instructions to its own system prompt. */
	readonly handlesPlanMode?: boolean;
	prompt(text: string, signal?: AbortSignal, takeSteering?: () => string[], images?: NativeImage[]): Promise<void>;
	abort(): Promise<void>;
	compact(options?: { keepRecentTokens?: number }): Promise<{
		compacted: boolean;
		dropped: number;
		estimatedTokens: number;
	}>;
	usage(): RuntimeUsage;
	compactions?(): number;
	subscribe(listener: (event: RuntimeEvent) => void): () => void;
	selectedModel(): RuntimeModel | undefined;
	thinkingLevel(): ThinkingLevel;
	setModel(provider: string, modelId: string, thinkingLevel?: ThinkingLevel): Promise<void>;
	listModels(): Promise<ModelOption[]>;
	resources(): Resources;
	navigate(message: ChatMessage, role: "user" | "assistant"): Promise<BranchOutcome>;
	/** Inputs of the last run that ended in an error; undefined once a run succeeds. */
	failedTurn(): { text: string; images?: NativeImage[] } | undefined;
	/** True when the failed run completed a tool that may have side effects. */
	hasToolSideEffects(): boolean;
	/**
	 * Drop the failed turn (its user message and everything after it) from the
	 * runtime history and return what remains, so a same-turn retry sends the
	 * original text exactly once.
	 */
	rewindFailedTurn(): ChatMessage[];
	dispose(reason: "quit" | "reload"): Promise<void>;
	/** Model fallback message reported when the session was created. */
	modelFallbackMessage(): string | undefined;
}

export interface AgentRuntimeInput {
	sessionId: string;
	workspace: Workspace;
	pluginDevelopment: boolean;
	cwd: string;
	tools: WorkspaceTools;
	state: () => SessionDetail;
	transcriptFile?: string;
	browser: BrowserService;
	appPlugins?: AppPluginManager;
	pluginWorkspaceId: string;
	accessMode: () => AccessMode;
	requestApproval: (
		toolCallId: string,
		name: string,
		input: unknown,
		hunks?: ApprovalHunk[],
		reason?: string,
	) => Promise<ApprovalDecision>;
	refreshAfterPluginChange: () => Promise<void>;
	/** Sidecar file that keeps the manual compaction base across restarts. */
	sessionStateFile?: string;
	/** Full-text code index database shared by all sessions. */
	codeIndexFile?: string;
	/** Whether project-level MCP config for this workspace is currently trusted. */
	projectMcpTrusted?: () => boolean;
	/** Background task registry shared with the sidebar. */
	tasks?: TaskRegistry;
	extensions?: ExtensionRegistry;
}

export interface AgentRuntimeFactoryOptions {
	directory: string;
	agentDirectory?: string;
	providers?: { runtime(): Promise<NativeModelRuntime> };
	gateway?: () => Promise<NativeModelRuntime> | NativeModelRuntime;
	/** Project-level MCP config only loads for a trusted configuration hash. */
	mcpTrust?: { isTrustedSync(cwd: string): boolean };
	tasks?: TaskRegistry;
}

/** The runtime factory contract used by the session coordinator. */
export interface RuntimeFactory {
	open(input: AgentRuntimeInput): Promise<AgentRuntime>;
	listModels(): Promise<ModelOption[]>;
	modelDefaults(cwd: string): ProjectModelDefaults;
	defaultModelOrder(): Array<[provider: string, modelId: string]>;
}

type Settings = {
	defaultProvider?: string;
	defaultModel?: string;
	defaultThinkingLevel?: ThinkingLevel;
	modelThinkingLevels?: Record<string, ThinkingLevel>;
};

function readSettings(path: string): Settings {
	if (!existsSync(path)) return {};
	try {
		const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
		return typeof value === "object" && value !== null ? (value as Settings) : {};
	} catch {
		return {};
	}
}

/** Creates native runtimes for workbench sessions. */
export class AgentRuntimeFactory implements RuntimeFactory {
	private directory: string;
	private agentDirectory: string;
	private providers?: { runtime(): Promise<NativeModelRuntime> };
	private gateway?: () => Promise<NativeModelRuntime> | NativeModelRuntime;
	private mcpTrust?: { isTrustedSync(cwd: string): boolean };
	private tasks?: TaskRegistry;

	constructor(options: AgentRuntimeFactoryOptions) {
		this.directory = options.directory;
		this.agentDirectory = options.agentDirectory ?? join(options.directory, "agent");
		this.providers = options.providers;
		this.gateway = options.gateway;
		this.mcpTrust = options.mcpTrust;
		this.tasks = options.tasks;
	}

	defaultModelOrder(): Array<[provider: string, modelId: string]> {
		return [];
	}

	async listModels(): Promise<ModelOption[]> {
		const runtime = this.gateway ? await this.gateway() : await this.providers?.runtime();
		if (!runtime) return [];
		return runtime.getModels().map((model) => ({
			id: model.id,
			provider: model.provider,
			name: model.name,
			reasoning: model.reasoning,
			contextWindow: model.contextWindow,
			image: model.input?.includes("image") === true,
			available: true,
		}));
	}

	modelDefaults(cwd: string): ProjectModelDefaults {
		const global = readSettings(join(this.agentDirectory, "settings.json"));
		const project = readSettings(join(cwd, ".pi", "settings.json"));
		const settings = { ...global, ...project };
		return {
			provider: settings.defaultProvider,
			modelId: settings.defaultModel,
			thinkingLevel: (provider, modelId) => settings.modelThinkingLevels?.[`${provider}/${modelId}`],
			defaultThinkingLevel: () => settings.defaultThinkingLevel,
		};
	}

	async open(input: AgentRuntimeInput): Promise<AgentRuntime> {
		const runtime = this.gateway ? await this.gateway() : await this.providers?.runtime();
		if (!runtime) throw new HttpError(503, "模型运行时不可用");
		return new NativeAgentRuntime(
			{
				...input,
				sessionStateFile: join(this.directory, "session-state", `${input.sessionId}.compaction.json`),
				codeIndexFile: join(this.directory, "code-index.sqlite"),
				...(this.tasks ? { tasks: this.tasks } : {}),
				...(this.mcpTrust ? { projectMcpTrusted: () => this.mcpTrust!.isTrustedSync(input.cwd) } : {}),
			},
			runtime,
			this.agentDirectory,
		);
	}
}
