import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTerminalOutput } from "../src/services/terminal-output.ts";

test("plain output preserves Unicode, whitespace and blank lines", () => {
	const text = "构序 <script>alert('log')</script> & error\n\n\tend\n";
	const segments = parseTerminalOutput(text);
	assert.equal(segments.map((segment) => segment.text).join(""), text);
	assert.deepEqual(segments[0].style, {});
	assert.deepEqual(parseTerminalOutput(""), []);
});

test("terminal colors persist across lines and independent style codes", () => {
	const segments = parseTerminalOutput("\x1b[31mfirst\nsecond\x1b[1mbold\x1b[39mdefault\x1b[22mplain");
	assert.equal(segments[0].text, "first\nsecond");
	assert.equal(segments[0].style.color, "var(--danger)");
	assert.equal(segments[1].style.color, "var(--danger)");
	assert.equal(segments[1].style.fontWeight, 600);
	assert.equal(segments[2].style.color, undefined);
	assert.equal(segments[2].style.fontWeight, 600);
	assert.deepEqual(segments[3].style, {});
});

test("terminal output supports 256-color foregrounds and true-color backgrounds", () => {
	const [segment] = parseTerminalOutput("\x1b[38;5;196;48;2;12;34;56mcolor");
	assert.equal(segment.style.color, "rgb(255, 0, 0)");
	assert.equal(segment.style.backgroundColor, "rgb(12, 34, 56)");
	const [foreground] = parseTerminalOutput("\x1b[38;2;17;38;59mtrue color");
	assert.equal(foreground.style.color, "rgb(17, 38, 59)");
});

test("true colors retain their exact RGB values even when they match a system color", () => {
	const segments = parseTerminalOutput("\x1b[38;2;187;0;0mred\x1b[38;2;255;255;255mwhite\x1b[31msystem");
	assert.equal(segments[0].style.color, "rgb(187, 0, 0)");
	assert.equal(segments[1].style.color, "rgb(255, 255, 255)");
	assert.equal(segments[2].style.color, "var(--danger)");
});

test("palette grayscale, cube and system backgrounds resolve to CSS colors", () => {
	const segments = parseTerminalOutput("\x1b[38;5;255;48;5;67mgrayscale\x1b[41mred background");
	assert.equal(segments[0].style.color, "rgb(238, 238, 238)");
	assert.equal(segments[0].style.backgroundColor, "rgb(95, 135, 175)");
	assert.equal(segments[1].style.backgroundColor, "#bb0000");
});

test("terminal output combines decorations and resets them independently", () => {
	const segments = parseTerminalOutput("\x1b[1;2;3;4;9mstyled\x1b[24mno underline\x1b[0mplain");
	assert.deepEqual(segments[0].style, {
		fontWeight: 600,
		opacity: 0.5,
		fontStyle: "italic",
		textDecoration: "underline line-through",
	});
	assert.equal(segments[1].style.textDecoration, "line-through");
	assert.deepEqual(segments[2].style, {});
});

test("terminal output handles a reset followed by a color in the same sequence", () => {
	const segments = parseTerminalOutput("\x1b[1mold\x1b[0;32mgreen");
	assert.deepEqual(segments[1].style, { color: "var(--ok)" });
});

test("terminal colors are isolated between task buffers", () => {
	parseTerminalOutput("\x1b[31mfailed");
	assert.deepEqual(parseTerminalOutput("next task")[0].style, {});
});

test("partial escape sequences remain hidden until the next polling chunk completes them", () => {
	assert.equal(parseTerminalOutput("loading\x1b[38;2;")[0].text, "loading");
	const completed = parseTerminalOutput("loading\x1b[38;2;12;34;56mready");
	assert.equal(completed[1].text, "ready");
	assert.equal(completed[1].style.color, "rgb(12, 34, 56)");
});

test("terminal output strips OSC hyperlinks and cursor sequences without interpreting HTML", () => {
	const segments = parseTerminalOutput("\x1b]8;;https://example.com\x07<label>\x1b]8;;\x1b\\\x1b[2Kdone");
	assert.equal(segments.map((segment) => segment.text).join(""), "<label>done");
});

test("terminal output normalizes Windows newlines without adding a trailing line", () => {
	const segments = parseTerminalOutput("one\r\ntwo\rthree");
	assert.equal(segments.map((segment) => segment.text).join(""), "one\ntwo\nthree");
});

test("terminal output produces stable offsets for styled spans", () => {
	const segments = parseTerminalOutput("first\x1b[31mred\x1b[0mplain");
	assert.deepEqual(
		segments.map((segment) => segment.offset),
		[0, 5, 8],
	);
});
