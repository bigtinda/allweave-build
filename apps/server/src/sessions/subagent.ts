import type { NativeModelGateway, NativeTool, NativeToolResult, NativeWorkspace } from "@allweave/kernel";
import { runNativeLoop } from "@allweave/kernel";

const SUBAGENT_MAX_TURNS = 8;

/**
 * A subagent runs a second, restricted loop inside this process. It only gets
 * the read-only tools it is handed, so it can explore and summarise but cannot
 * write files or run commands without going through the main session.
 */
export function createSubagentTool(options: {
	sessionId: string;
	cwd: string;
	gateway: NativeModelGateway;
	workspace: NativeWorkspace;
	tools: NativeTool[];
	maxTurns?: number;
}): NativeTool {
	return {
		name: "delegate_task",
		description:
			"Delegate a focused read-only investigation to a subagent and get its final answer. Use it for searches and summaries that would otherwise flood this conversation.",
		parameters: {
			type: "object",
			properties: {
				task: { type: "string", description: "What the subagent should investigate and report" },
			},
			required: ["task"],
			additionalProperties: false,
		},
		readOnly: true,
		execute: async (input, context): Promise<NativeToolResult> => {
			const task = typeof input.task === "string" ? input.task.trim() : "";
			if (!task) return { content: "task is required", isError: true };
			const readOnly = options.tools.filter((tool) => tool.readOnly === true);
			if (readOnly.length === 0) return { content: "没有可用于子智能体的只读工具", isError: true };
			let answer = "";
			const messages = await runNativeLoop(
				{
					signal: context.signal,
					sessionId: `${options.sessionId}:subagent`,
					cwd: options.cwd,
					system:
						"You are a read-only research subagent. Investigate the task with the tools you have and reply with a concise answer. You cannot modify files.",
					gateway: options.gateway,
					tools: readOnly,
					workspace: options.workspace,
					maxTurns: options.maxTurns ?? SUBAGENT_MAX_TURNS,
					onEvent: (event) => {
						if (event.type === "message.completed" && event.message?.role === "assistant") {
							answer = event.message.text ?? answer;
						}
					},
				},
				[],
				task,
			);
			for (const message of messages.toReversed()) {
				if (message.role === "assistant" && message.text) {
					answer = message.text;
					break;
				}
			}
			return { content: answer || "子智能体没有返回内容" };
		},
	};
}
