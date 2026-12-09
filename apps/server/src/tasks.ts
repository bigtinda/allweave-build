import { randomUUID } from "node:crypto";
import { HttpError } from "./security.ts";

export type TaskKind = "terminal" | "test";
export type TaskStatus = "running" | "succeeded" | "failed" | "killed";

export interface TaskOutput {
	data: string;
	nextOffset: number;
	running: boolean;
	exitCode: number | null;
}

export interface TaskHandle {
	read(offset: number): TaskOutput;
	kill(): void;
}

export interface TaskView {
	id: string;
	sessionId: string;
	kind: TaskKind;
	label: string;
	cwd: string;
	shell?: string;
	startedAt: string;
	status: TaskStatus;
	exitCode: number | null;
}

interface Entry {
	view: TaskView;
	handle: TaskHandle;
	/** Monotonic order, so tasks added in the same millisecond still list newest first. */
	order: number;
}

/**
 * Registry for background work shown in the sidebar task panel. Terminal
 * commands and test runs appear in one list with a shared output and kill
 * contract, so the UI only needs one view.
 */
export class TaskRegistry {
	private readonly entries = new Map<string, Entry>();
	private sequence = 0;

	/** Register a running task and derive its status from the handle when listed. */
	add(input: {
		sessionId: string;
		kind: TaskKind;
		label: string;
		cwd: string;
		shell?: string;
		handle: TaskHandle;
	}): TaskView {
		const task: Entry = {
			view: {
				id: randomUUID(),
				sessionId: input.sessionId,
				kind: input.kind,
				label: input.label,
				cwd: input.cwd,
				shell: input.shell,
				startedAt: new Date().toISOString(),
				status: "running",
				exitCode: null,
			},
			handle: input.handle,
			order: ++this.sequence,
		};
		this.entries.set(task.view.id, task);
		return { ...task.view };
	}

	/** Tasks of one session, newest first, with refreshed status. */
	list(sessionId: string): TaskView[] {
		return [...this.entries.values()]
			.filter((entry) => entry.view.sessionId === sessionId)
			.sort((left, right) => right.view.startedAt.localeCompare(left.view.startedAt) || right.order - left.order)
			.map((entry) => this.refresh(entry));
	}

	output(sessionId: string, id: string, offset: number): TaskOutput {
		const entry = this.require(sessionId, id);
		const output = entry.handle.read(offset);
		this.applyOutput(entry, output);
		return output;
	}

	kill(sessionId: string, id: string): TaskView {
		const entry = this.require(sessionId, id);
		entry.handle.kill();
		entry.view.status = "killed";
		return { ...entry.view };
	}

	/** Drop finished tasks of a session, keeping any that still run. */
	clear(sessionId: string, id?: string): void {
		for (const [key, entry] of [...this.entries]) {
			if (entry.view.sessionId !== sessionId) continue;
			if (id && key !== id) continue;
			if (this.refresh(entry).status === "running") continue;
			this.entries.delete(key);
		}
	}

	private require(sessionId: string, id: string): Entry {
		const entry = this.entries.get(id);
		if (!entry || entry.view.sessionId !== sessionId) throw new HttpError(404, "任务不存在");
		return entry;
	}

	private refresh(entry: Entry): TaskView {
		const output = entry.handle.read(Number.MAX_SAFE_INTEGER);
		this.applyOutput(entry, output);
		return { ...entry.view };
	}

	private applyOutput(entry: Entry, output: TaskOutput): void {
		if (output.running) {
			entry.view.status = "running";
			return;
		}
		entry.view.exitCode = output.exitCode;
		if (entry.view.status === "killed") return;
		entry.view.status = output.exitCode === 0 ? "succeeded" : "failed";
	}
}
