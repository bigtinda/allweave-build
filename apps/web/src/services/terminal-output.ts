import Anser from "anser";
import type { CSSProperties } from "react";

// Keep the system colors readable on the workbench's light background.
const SYSTEM_COLORS: Record<string, readonly [foreground: string, background: string]> = {
	"ansi-black": ["var(--text)", "#000000"],
	"ansi-red": ["var(--danger)", "#bb0000"],
	"ansi-green": ["var(--ok)", "#00bb00"],
	"ansi-yellow": ["var(--warn)", "#bbbb00"],
	"ansi-blue": ["var(--blue)", "#0000bb"],
	"ansi-magenta": ["#8a4bb5", "#bb00bb"],
	"ansi-cyan": ["#1d6e75", "#00bbbb"],
	"ansi-white": ["var(--text-2)", "#ffffff"],
	"ansi-bright-black": ["var(--text-3)", "#555555"],
	"ansi-bright-red": ["var(--danger)", "#ff5555"],
	"ansi-bright-green": ["var(--ok)", "#00ff00"],
	"ansi-bright-yellow": ["var(--warn)", "#ffff55"],
	"ansi-bright-blue": ["var(--blue)", "#5555ff"],
	"ansi-bright-magenta": ["#8a4bb5", "#ff55ff"],
	"ansi-bright-cyan": ["#1d6e75", "#55ffff"],
	"ansi-bright-white": ["var(--text-2)", "#ffffff"],
};

function terminalColor(color: string, trueColor: string, foreground: boolean): string {
	if (color === "ansi-truecolor") return `rgb(${trueColor})`;
	const system = SYSTEM_COLORS[color];
	if (system) return system[foreground ? 0 : 1];
	// Anser exposes extended colors as palette indices when using class output.
	const index = Number(color.slice("ansi-palette-".length));
	if (index >= 232) {
		const level = 8 + (index - 232) * 10;
		return `rgb(${level}, ${level}, ${level})`;
	}
	const cube = index - 16;
	const levels = [0, 95, 135, 175, 215, 255];
	return `rgb(${levels[Math.floor(cube / 36)]}, ${levels[Math.floor(cube / 6) % 6]}, ${levels[cube % 6]})`;
}

export interface TerminalSegment {
	offset: number;
	text: string;
	style: CSSProperties;
}

export function parseTerminalOutput(text: string): TerminalSegment[] {
	// Parse the complete buffer so colors survive line breaks and polling chunks.
	// Each parse owns its state, so switching tasks cannot inherit another log's colors.
	const normalized = text
		.replace(/\r\n?/gu, "\n")
		.replace(/\u001b\][\s\S]*?(?:\u0007|\u001b\\|$)/gu, "")
		.replace(/\u001b\[[0-?]*[ -/]*$/u, "");
	let offset = 0;
	return Anser.ansiToJson(normalized, { remove_empty: true, use_classes: true }).map((entry) => {
		const style: CSSProperties = {};
		if (entry.fg) style.color = terminalColor(entry.fg, entry.fg_truecolor, true);
		if (entry.bg) style.backgroundColor = terminalColor(entry.bg, entry.bg_truecolor, false);
		if (entry.decorations.includes("bold")) style.fontWeight = 600;
		if (entry.decorations.includes("dim")) style.opacity = 0.5;
		if (entry.decorations.includes("italic")) style.fontStyle = "italic";
		if (entry.decorations.includes("hidden")) style.visibility = "hidden";
		const decorations: string[] = [];
		if (entry.decorations.includes("underline")) decorations.push("underline");
		if (entry.decorations.includes("strikethrough")) decorations.push("line-through");
		if (decorations.length) style.textDecoration = decorations.join(" ");
		const segment = { offset, text: entry.content, style };
		offset += entry.content.length;
		return segment;
	});
}
