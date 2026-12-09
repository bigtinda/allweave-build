import { type FSWatcher, watch } from "node:fs";
import { sep } from "node:path";

export interface WorkspaceFileChange {
	type: "file.changed";
	path: string;
}

type Listener = (change: WorkspaceFileChange) => void;

const DEBOUNCE_MS = 300;

/**
 * Watches one workspace and tells subscribers about file changes. Events are
 * debounced and de-duplicated so a save burst yields one refresh.
 */
export class WorkspaceEvents {
	private readonly watchers = new Map<string, { root: string; watcher: FSWatcher; listeners: Set<Listener> }>();
	private readonly pending = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();

	subscribe(workspaceId: string, root: string, listener: Listener): () => void {
		let entry = this.watchers.get(workspaceId);
		if (!entry) {
			const watcher = watch(root, { recursive: true }, (_event, filename) => {
				if (!filename) return;
				const path = filename.split(sep).join("/");
				if (path.split("/").some((part) => part === "node_modules" || part === ".git" || part === ".allweave")) {
					return;
				}
				this.schedule(workspaceId, path);
			});
			watcher.on("error", () => this.close(workspaceId));
			entry = { root, watcher, listeners: new Set() };
			this.watchers.set(workspaceId, entry);
		}
		entry.listeners.add(listener);
		return () => {
			entry.listeners.delete(listener);
			if (entry.listeners.size === 0) this.close(workspaceId);
		};
	}

	private schedule(workspaceId: string, path: string): void {
		const timers = this.pending.get(workspaceId) ?? new Map();
		const existing = timers.get(path);
		if (existing) clearTimeout(existing);
		timers.set(
			path,
			setTimeout(() => {
				timers.delete(path);
				const entry = this.watchers.get(workspaceId);
				if (!entry) return;
				for (const listener of entry.listeners) listener({ type: "file.changed", path });
			}, DEBOUNCE_MS),
		);
		this.pending.set(workspaceId, timers);
	}

	private close(workspaceId: string): void {
		const entry = this.watchers.get(workspaceId);
		if (!entry) return;
		entry.watcher.close();
		this.watchers.delete(workspaceId);
		for (const timer of this.pending.get(workspaceId)?.values() ?? []) clearTimeout(timer);
		this.pending.delete(workspaceId);
	}

	closeAll(): void {
		for (const workspaceId of [...this.watchers.keys()]) this.close(workspaceId);
	}
}
