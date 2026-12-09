import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "../src/security.ts";
import { type TaskHandle, TaskRegistry } from "../src/tasks.ts";

function handle(): TaskHandle & { output: string; running: boolean; killed: boolean; exit: number | null } {
	const state = {
		output: "",
		running: true,
		killed: false,
		exit: null as number | null,
		read(offset: number) {
			return {
				data: state.output.slice(Math.min(offset, state.output.length)),
				nextOffset: state.output.length,
				running: state.running,
				exitCode: state.exit,
			};
		},
		kill() {
			state.killed = true;
			state.running = false;
			state.exit = 1;
		},
	};
	return state;
}

test("lists running tasks newest first and refreshes their status", () => {
	const tasks = new TaskRegistry();
	const first = tasks.add({
		sessionId: "session",
		kind: "terminal",
		label: "npm test",
		cwd: "/workspace",
		handle: handle(),
	});
	assert.equal(first.status, "running");
	assert.equal(first.kind, "terminal");
	assert.equal(tasks.list("session").length, 1);
	assert.equal(tasks.list("other").length, 0);

	const running = handle();
	tasks.add({ sessionId: "session", kind: "test", label: "run_tests", cwd: "/workspace", handle: running });
	running.output = "ok\n";
	running.running = false;
	running.exit = 0;
	assert.equal(tasks.output("session", tasks.list("session")[0]!.id, 0).data, "ok\n");
	const statuses = tasks.list("session").map((task) => task.status);
	assert.deepEqual(statuses.sort(), ["running", "succeeded"]);
});

test("reads output from an offset and kills a task", () => {
	const tasks = new TaskRegistry();
	const running = handle();
	const task = tasks.add({
		sessionId: "session",
		kind: "terminal",
		label: "watch",
		cwd: "/workspace",
		handle: running,
	});
	running.output = "first\n";
	const page = tasks.output("session", task.id, 0);
	assert.equal(page.data, "first\n");
	assert.equal(page.nextOffset, 6);

	running.output += "second\n";
	assert.equal(tasks.output("session", task.id, page.nextOffset).data, "second\n");

	assert.equal(tasks.kill("session", task.id).status, "killed");
	assert.equal(running.killed, true);
	assert.equal(tasks.output("session", task.id, 0).running, false);
});

test("rejects unknown tasks and clears only finished ones", () => {
	const tasks = new TaskRegistry();
	const running = handle();
	const done = handle();
	const live = tasks.add({ sessionId: "session", kind: "terminal", label: "live", cwd: "/", handle: running });
	tasks.add({ sessionId: "session", kind: "terminal", label: "done", cwd: "/", handle: done });
	done.running = false;
	done.exit = 0;
	assert.ok(
		tasks.list("session").some((task) => task.label === "done" && task.status === "succeeded"),
		"a finished task reports its exit status",
	);

	tasks.clear("session");
	const remaining = tasks.list("session").map((task) => task.id);
	assert.deepEqual(remaining, [live.id], "a running task survives clearing");
	tasks.kill("session", live.id);
	tasks.clear("session");
	assert.deepEqual(tasks.list("session"), []);

	assert.throws(
		() => tasks.output("session", "missing", 0),
		(error: unknown) => error instanceof HttpError && error.statusCode === 404,
	);
});
