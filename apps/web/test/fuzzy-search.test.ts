import assert from "node:assert/strict";
import { test } from "node:test";
import { createSearchIndex } from "../src/services/fuzzy-search.ts";

test("search tolerates a typo and ranks the exact title first", () => {
	const index = createSearchIndex(
		[{ title: "Authentication" }, { title: "Authentcation" }, { title: "Database migration" }],
		["title"],
	);
	assert.deepEqual(
		index.search("Authentication").map((result) => result.item.title),
		["Authentication", "Authentcation"],
	);
});

test("search finds Chinese text and matches late in a long title", () => {
	const title = `${"项目开发记录 ".repeat(20)}修复终端颜色`;
	const index = createSearchIndex([{ title }], ["title"]);
	assert.equal(index.search("终端颜色")[0]?.item.title, title);
	assert.equal(index.search("终").length, 1);
});

test("search can rank a title above a model-name match", () => {
	const index = createSearchIndex(
		[
			{ title: "Release planning", model: { name: "Claude" } },
			{ title: "Claude", model: { name: "Other" } },
			{ title: "Local session" },
		],
		[{ name: "title", weight: 2 }, "model.name"],
	);
	assert.equal(index.search("claude")[0]?.item.title, "Claude");
	assert.equal(index.search("claude").length, 2);
});

test("command search accepts an English tool alias and a Chinese label", () => {
	const index = createSearchIndex(
		[
			{ title: "打开终端与后台任务", tool: "terminal" },
			{ title: "设置 · 存储与备份", section: "storage" },
		],
		["title", "tool", "section"],
	);
	assert.equal(index.search("termnal")[0]?.item.tool, "terminal");
	assert.equal(index.search("备份")[0]?.item.section, "storage");
});

test("search handles accents, case, empty collections and non-matches", () => {
	const index = createSearchIndex([{ title: "Café" }], ["title"]);
	assert.equal(index.search("CAFE").length, 1);
	assert.deepEqual(index.search("unrelated"), []);
	assert.equal(index.search("")[0]?.item.title, "Café");
	assert.deepEqual(createSearchIndex<{ title: string }>([], ["title"]).search("test"), []);
});

test("search limits results without mutating the original order", () => {
	const items = [{ title: "Terminal task" }, { title: "Terminal logs" }, { title: "Terminal" }];
	const index = createSearchIndex(items, ["title"]);
	assert.equal(index.search("terminal", { limit: 1 })[0]?.item.title, "Terminal");
	assert.equal(items[0].title, "Terminal task");
});

test("search accepts literal punctuation and queries longer than 32 characters", () => {
	const title = "Fix [parser] matching across long authentication configuration names";
	const index = createSearchIndex([{ title }], ["title"]);
	assert.equal(index.search("[parser]")[0]?.item.title, title);
	assert.equal(index.search(title)[0]?.item.title, title);
});
