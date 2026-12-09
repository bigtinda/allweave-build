import type { FileContent } from "@allweave/protocol";
import { create } from "zustand";
import { api } from "../services/api.ts";
import { baseName, languageForPath } from "../services/format.ts";

export interface EditorTab {
	path: string;
	name: string;
	content: string;
	savedContent: string;
	revision: string;
	dirty: boolean;
	readOnly: boolean;
	kind: "file" | "diff";
	diff?: string;
	diffStaged?: boolean;
}

interface EditorState {
	workspaceId: string;
	tabs: EditorTab[];
	activePath: string;
	loadingPath: string;
	error: string;
	open: (workspaceId: string, path: string, options?: { preview?: boolean }) => Promise<void>;
	openDiff: (workspaceId: string, path: string, diff: string, staged: boolean) => void;
	activate: (path: string) => void;
	update: (path: string, content: string) => void;
	setSaved: (path: string, content: string, revision: string) => void;
	close: (path: string) => void;
	closeAll: () => void;
	reset: (workspaceId: string) => void;
	setError: (error: string) => void;
}

function draftKey(workspaceId: string, path: string): string {
	return `build.draft.${workspaceId}.${path}`;
}

function readDraft(workspaceId: string, path: string): string | undefined {
	try {
		return localStorage.getItem(draftKey(workspaceId, path)) ?? undefined;
	} catch {
		return undefined;
	}
}

function writeDraft(workspaceId: string, path: string, content: string): void {
	try {
		localStorage.setItem(draftKey(workspaceId, path), content);
	} catch {
		// Ignore quota errors.
	}
}

function removeDraft(workspaceId: string, path: string): void {
	try {
		localStorage.removeItem(draftKey(workspaceId, path));
	} catch {
		// Ignore.
	}
}

export const useEditorStore = create<EditorState>((set, get) => ({
	workspaceId: "",
	tabs: [],
	activePath: "",
	loadingPath: "",
	error: "",

	open: async (workspaceId, path, options) => {
		const state = get();
		if (state.workspaceId !== workspaceId) {
			set({ workspaceId, tabs: [], activePath: "", error: "", loadingPath: "" });
		}
		const existing = get().tabs.find((tab) => tab.path === path);
		if (existing) {
			set({ activePath: path });
			return;
		}
		set({ loadingPath: path, error: "" });
		try {
			const preview = options?.preview ?? false;
			const file = await api<FileContent>(
				`/workspaces/${workspaceId}/file?path=${encodeURIComponent(path)}${preview ? "&preview=true" : ""}`,
			);
			const draft = preview ? undefined : readDraft(workspaceId, path);
			const content = draft ?? file.content;
			const tab: EditorTab = {
				path,
				name: baseName(path),
				content,
				savedContent: file.content,
				revision: file.revision,
				dirty: draft !== undefined && draft !== file.content,
				readOnly: Boolean(file.truncated) || preview,
				kind: "file",
			};
			set((current) => {
				const base = current.workspaceId === workspaceId ? current : get();
				const tabs = [...base.tabs.filter((entry) => entry.kind === "file" || entry.path !== path), tab];
				const limited = tabs.length > 14 ? tabs.slice(tabs.length - 14) : tabs;
				return { tabs: limited, activePath: path, loadingPath: "" };
			});
		} catch (error) {
			set({ loadingPath: "", error: error instanceof Error ? error.message : String(error) });
		}
	},

	openDiff: (workspaceId, path, diff, staged) => {
		if (get().workspaceId !== workspaceId) set({ workspaceId, tabs: [], activePath: "", error: "" });
		const key = `${path}::diff`;
		const existing = get().tabs.find((tab) => tab.path === key);
		if (existing) {
			set((state) => ({
				activePath: key,
				tabs: state.tabs.map((tab) => (tab.path === key ? { ...tab, diff, diffStaged: staged } : tab)),
			}));
			return;
		}
		const tab: EditorTab = {
			path: key,
			name: `${baseName(path)} · diff`,
			content: "",
			savedContent: "",
			revision: "",
			dirty: false,
			readOnly: true,
			kind: "diff",
			diff,
			diffStaged: staged,
		};
		set((state) => ({ tabs: [...state.tabs, tab], activePath: key }));
	},

	activate: (path) => set({ activePath: path }),

	update: (path, content) => {
		const { workspaceId } = get();
		writeDraft(workspaceId, path, content);
		set((state) => ({
			tabs: state.tabs.map((tab) =>
				tab.path === path ? { ...tab, content, dirty: content !== tab.savedContent } : tab,
			),
		}));
	},

	setSaved: (path, content, revision) => {
		const { workspaceId } = get();
		removeDraft(workspaceId, path);
		set((state) => ({
			tabs: state.tabs.map((tab) =>
				tab.path === path ? { ...tab, content, savedContent: content, revision, dirty: false } : tab,
			),
		}));
	},

	close: (path) => {
		const { workspaceId, tabs, activePath } = get();
		const tab = tabs.find((entry) => entry.path === path);
		if (tab && tab.kind === "file") removeDraft(workspaceId, path);
		const remaining = tabs.filter((entry) => entry.path !== path);
		let nextActive = activePath;
		if (activePath === path) nextActive = remaining.at(-1)?.path ?? "";
		set({ tabs: remaining, activePath: nextActive });
	},

	closeAll: () => set({ tabs: [], activePath: "" }),
	reset: (workspaceId) => set({ workspaceId, tabs: [], activePath: "", error: "", loadingPath: "" }),
	setError: (error) => set({ error }),
}));

export function tabLanguage(tab: EditorTab): string {
	return tab.kind === "diff" ? "diff" : languageForPath(tab.path);
}
