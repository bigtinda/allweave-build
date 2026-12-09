import type { Monaco } from "@monaco-editor/react";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

export function installMonacoEnvironment(): void {
	(
		globalThis as unknown as {
			MonacoEnvironment: { getWorker: (moduleId: string, label: string) => Worker };
		}
	).MonacoEnvironment = {
		getWorker(_moduleId, label) {
			if (label === "json") return new jsonWorker();
			if (label === "css" || label === "scss" || label === "less") return new cssWorker();
			if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
			if (label === "typescript" || label === "javascript") return new tsWorker();
			return new editorWorker();
		},
	};
}

export const BUILD_LIGHT = "build-light";

export function defineBuildTheme(monaco: Monaco): void {
	// The workbench opens files without a tsconfig project; suppress the noisy
	// "cannot find module" markers so the editor matches the design.
	monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
		noSemanticValidation: true,
		noSyntaxValidation: false,
	});
	monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
		noSemanticValidation: true,
		noSyntaxValidation: true,
	});
	monaco.editor.defineTheme(BUILD_LIGHT, {
		base: "vs",
		inherit: true,
		rules: [
			{ token: "comment", foreground: "8E8E94", fontStyle: "italic" },
			{ token: "keyword", foreground: "2F6FED" },
			{ token: "string", foreground: "1D7F4F" },
			{ token: "number", foreground: "A03A00" },
			{ token: "type", foreground: "8A4B00" },
			{ token: "class", foreground: "8A4B00" },
			{ token: "function", foreground: "111113" },
			{ token: "variable", foreground: "111113" },
			{ token: "delimiter", foreground: "6B6B70" },
			{ token: "tag", foreground: "2F6FED" },
			{ token: "attribute.name", foreground: "8A4B00" },
			{ token: "attribute.value", foreground: "1D7F4F" },
		],
		colors: {
			"editor.background": "#FFFFFF",
			"editor.foreground": "#111113",
			"editorLineNumber.foreground": "#B4B4BA",
			"editorLineNumber.activeForeground": "#6B6B70",
			"editor.lineHighlightBackground": "#F2F6FE",
			"editor.lineHighlightBorder": "#00000000",
			"editor.selectionBackground": "#C7DCFD",
			"editor.inactiveSelectionBackground": "#E8F0FE",
			"editorCursor.foreground": "#111113",
			"editorIndentGuide.background1": "#F0F0F2",
			"editorIndentGuide.activeBackground1": "#D7D7DB",
			"editorWhitespace.foreground": "#E8E8EA",
			"editorGutter.background": "#FFFFFF",
			"editorWidget.background": "#FFFFFF",
			"editorWidget.border": "#D7D7DB",
			"editorSuggestWidget.background": "#FFFFFF",
			"editorSuggestWidget.border": "#D7D7DB",
			"editorSuggestWidget.selectedBackground": "#F2F6FE",
			"editorHoverWidget.background": "#FFFFFF",
			"editorHoverWidget.border": "#D7D7DB",
			"scrollbarSlider.background": "#D7D7DB80",
			"scrollbarSlider.hoverBackground": "#B4B4BA80",
			"scrollbarSlider.activeBackground": "#8E8E9480",
			"editorOverviewRuler.border": "#00000000",
			"minimap.background": "#FFFFFF",
		},
	});
}
