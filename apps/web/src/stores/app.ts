import type { AccessMode, ThinkingLevel } from "@allweave/protocol";
import { create } from "zustand";

export type AppView = "sessions" | "settings";
export type WorkbenchTool = "editor" | "files" | "git" | "terminal" | "browser";
export type SessionsFilter = "active" | "all" | "archived";
export type SettingsSection =
	| "general"
	| "models"
	| "permissions"
	| "skills"
	| "marketplace"
	| "mcp"
	| "remote"
	| "connect"
	| "update"
	| "storage"
	| "usage";

export const WORKBENCH_TOOLS: WorkbenchTool[] = ["editor", "files", "git", "terminal", "browser"];

const isWorkbenchTool = (value: unknown): value is WorkbenchTool =>
	typeof value === "string" && (WORKBENCH_TOOLS as string[]).includes(value);

export interface DefaultModelPreference {
	provider: string;
	id: string;
	name: string;
}

export interface Preferences {
	defaultThinkingLevel: ThinkingLevel;
	defaultAccessMode: AccessMode;
	defaultModel?: DefaultModelPreference;
	showUsageInTopBar: boolean;
}

export interface PanelState {
	left: boolean;
	right: boolean;
}

export type Panels = Record<AppView, PanelState>;

export interface PanelWidths {
	left: number;
	right: number;
}

const STORAGE_KEY = "build.ui.v2";

export const DEFAULT_PANELS: Panels = {
	sessions: { left: true, right: true },
	settings: { left: true, right: false },
};

export const DEFAULT_PANEL_WIDTHS: PanelWidths = { left: 232, right: 760 };

interface Persisted {
	view: AppView;
	workspaceId: string;
	sessionId: string;
	settingsSection: SettingsSection;
	preferences: Preferences;
	panels: Panels;
	workbenchTabs: WorkbenchTool[];
	activeTool: WorkbenchTool | null;
	panelWidths: PanelWidths;
}

const DEFAULTS: Persisted = {
	view: "sessions",
	workspaceId: "",
	sessionId: "",
	settingsSection: "models",
	preferences: {
		defaultThinkingLevel: "medium",
		defaultAccessMode: "auto",
		showUsageInTopBar: true,
	},
	panels: DEFAULT_PANELS,
	workbenchTabs: [],
	activeTool: null,
	panelWidths: DEFAULT_PANEL_WIDTHS,
};

function loadPersisted(): Persisted {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return DEFAULTS;
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return DEFAULTS;
		const value = parsed as Partial<Persisted>;
		const workbenchTabs = Array.isArray(value.workbenchTabs)
			? value.workbenchTabs.filter(isWorkbenchTool)
			: DEFAULTS.workbenchTabs;
		const activeTool =
			isWorkbenchTool(value.activeTool) && workbenchTabs.includes(value.activeTool) ? value.activeTool : null;
		const widths = value.panelWidths;
		return {
			view: value.view === "settings" ? "settings" : "sessions",
			workspaceId: value.workspaceId ?? "",
			sessionId: value.sessionId ?? "",
			settingsSection: value.settingsSection ?? DEFAULTS.settingsSection,
			preferences: { ...DEFAULTS.preferences, ...(value.preferences ?? {}) },
			panels: {
				sessions: { ...DEFAULT_PANELS.sessions, ...(value.panels?.sessions ?? {}) },
				settings: { ...DEFAULT_PANELS.settings, ...(value.panels?.settings ?? {}) },
			},
			workbenchTabs,
			activeTool,
			panelWidths: {
				left: typeof widths?.left === "number" ? widths.left : DEFAULT_PANEL_WIDTHS.left,
				right: typeof widths?.right === "number" ? widths.right : DEFAULT_PANEL_WIDTHS.right,
			},
		};
	} catch {
		return DEFAULTS;
	}
}

function persist(next: Persisted): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Storage may be unavailable; the UI still works for this session.
	}
}

interface AppState extends Persisted {
	references: string[];
	setView: (view: AppView) => void;
	setWorkspaceId: (workspaceId: string) => void;
	setSessionId: (sessionId: string) => void;
	setSettingsSection: (section: SettingsSection) => void;
	setPreferences: (patch: Partial<Preferences>) => void;
	setPanel: (view: AppView, side: keyof PanelState, open: boolean) => void;
	openTool: (tool: WorkbenchTool) => void;
	closeTool: (tool: WorkbenchTool) => void;
	activateTool: (tool: WorkbenchTool | null) => void;
	setPanelWidth: (side: keyof PanelWidths, width: number) => void;
	addReference: (path: string) => void;
	removeReference: (path: string) => void;
	clearReferences: () => void;
}

const initial = loadPersisted();

export const useAppStore = create<AppState>((set) => {
	const commit = (patch: Partial<Persisted>) => {
		set((state) => {
			const next = { ...state, ...patch };
			persist({
				view: next.view,
				workspaceId: next.workspaceId,
				sessionId: next.sessionId,
				settingsSection: next.settingsSection,
				preferences: next.preferences,
				panels: next.panels,
				workbenchTabs: next.workbenchTabs,
				activeTool: next.activeTool,
				panelWidths: next.panelWidths,
			});
			return patch;
		});
	};
	return {
		...initial,
		references: [],
		addReference: (path) =>
			set((state) => ({
				references: state.references.includes(path) ? state.references : [...state.references, path].slice(-20),
			})),
		removeReference: (path) => set((state) => ({ references: state.references.filter((entry) => entry !== path) })),
		clearReferences: () => set({ references: [] }),
		setView: (view) => commit({ view }),
		setWorkspaceId: (workspaceId) => commit({ workspaceId, sessionId: "" }),
		setSessionId: (sessionId) => commit({ sessionId }),
		setSettingsSection: (settingsSection) => commit({ settingsSection }),
		setPreferences: (patch) =>
			set((state) => {
				const preferences = { ...state.preferences, ...patch };
				persist({
					view: state.view,
					workspaceId: state.workspaceId,
					sessionId: state.sessionId,
					settingsSection: state.settingsSection,
					preferences,
					panels: state.panels,
					workbenchTabs: state.workbenchTabs,
					activeTool: state.activeTool,
					panelWidths: state.panelWidths,
				});
				return { preferences };
			}),
		setPanel: (view, side, open) =>
			set((state) => {
				const panels: Panels = {
					...state.panels,
					[view]: { ...state.panels[view], [side]: open },
				};
				persist({
					view: state.view,
					workspaceId: state.workspaceId,
					sessionId: state.sessionId,
					settingsSection: state.settingsSection,
					preferences: state.preferences,
					panels,
					workbenchTabs: state.workbenchTabs,
					activeTool: state.activeTool,
					panelWidths: state.panelWidths,
				});
				return { panels };
			}),
		openTool: (tool) =>
			set((state) => {
				const workbenchTabs = state.workbenchTabs.includes(tool)
					? state.workbenchTabs
					: [...state.workbenchTabs, tool];
				persist({
					view: state.view,
					workspaceId: state.workspaceId,
					sessionId: state.sessionId,
					settingsSection: state.settingsSection,
					preferences: state.preferences,
					panels: state.panels,
					workbenchTabs,
					activeTool: tool,
					panelWidths: state.panelWidths,
				});
				return { workbenchTabs, activeTool: tool };
			}),
		closeTool: (tool) =>
			set((state) => {
				const workbenchTabs = state.workbenchTabs.filter((entry) => entry !== tool);
				const activeTool =
					state.activeTool === tool ? (workbenchTabs[workbenchTabs.length - 1] ?? null) : state.activeTool;
				persist({
					view: state.view,
					workspaceId: state.workspaceId,
					sessionId: state.sessionId,
					settingsSection: state.settingsSection,
					preferences: state.preferences,
					panels: state.panels,
					workbenchTabs,
					activeTool,
					panelWidths: state.panelWidths,
				});
				return { workbenchTabs, activeTool };
			}),
		activateTool: (activeTool) =>
			set((state) => {
				persist({
					view: state.view,
					workspaceId: state.workspaceId,
					sessionId: state.sessionId,
					settingsSection: state.settingsSection,
					preferences: state.preferences,
					panels: state.panels,
					workbenchTabs: state.workbenchTabs,
					activeTool,
					panelWidths: state.panelWidths,
				});
				return { activeTool };
			}),
		setPanelWidth: (side, width) =>
			set((state) => {
				const panelWidths = { ...state.panelWidths, [side]: width };
				persist({
					view: state.view,
					workspaceId: state.workspaceId,
					sessionId: state.sessionId,
					settingsSection: state.settingsSection,
					preferences: state.preferences,
					panels: state.panels,
					workbenchTabs: state.workbenchTabs,
					activeTool: state.activeTool,
					panelWidths,
				});
				return { panelWidths };
			}),
	};
});
