import assert from "node:assert/strict";
import test from "node:test";
import { decideToolAccess } from "../src/engine/policy.ts";
import type { NativeTool } from "../src/engine/types.ts";

const read: NativeTool = {
	name: "read",
	description: "",
	parameters: {},
	readOnly: true,
	async execute() {
		return { content: "" };
	},
};
const write: NativeTool = { ...read, name: "write", readOnly: false };
const edit: NativeTool = { ...read, name: "edit", readOnly: false };
const bash: NativeTool = { ...read, name: "bash", readOnly: false };
const custom: NativeTool = { ...read, name: "custom_tool", readOnly: false };

test("read-only tools are allowed in every mode", () => {
	for (const mode of ["plan", "ask", "auto", "full"] as const) {
		assert.equal(decideToolAccess(read, mode).action, "allow");
	}
});

test("auto defers every state-changing call to the caller", () => {
	assert.equal(decideToolAccess(write, "plan").action, "deny");
	assert.equal(decideToolAccess(edit, "plan").action, "deny");
	assert.equal(decideToolAccess(bash, "plan").action, "deny");
	assert.equal(decideToolAccess(write, "ask").action, "ask");
	assert.equal(decideToolAccess(edit, "ask").action, "ask");
	assert.equal(decideToolAccess(bash, "ask").action, "ask");
	assert.equal(decideToolAccess(write, "auto").action, "ask");
	assert.equal(decideToolAccess(edit, "auto").action, "ask");
	assert.equal(decideToolAccess(bash, "auto").action, "ask");
	assert.equal(decideToolAccess(custom, "auto").action, "ask");
	assert.equal(decideToolAccess(bash, "full").action, "allow");
	assert.equal(decideToolAccess(custom, "full").action, "allow");
});
