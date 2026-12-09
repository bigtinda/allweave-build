import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	createTaskTrackedTestTool,
	createTestRunnerTool,
	detectTestCommand,
	failureLines,
	parseTestCounts,
	runCommand,
} from "../src/sessions/test-runner.ts";
import { TaskRegistry } from "../src/tasks.ts";

test("detects a test command from package scripts", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-test-runner-"));
	try {
		await writeFile(
			join(directory, "package.json"),
			JSON.stringify({ scripts: { test: 'echo "no test specified"' } }),
		);
		assert.equal(await detectTestCommand(directory), undefined, "the npm placeholder is not a real test");

		await writeFile(join(directory, "package.json"), JSON.stringify({ scripts: { "test:unit": "node --test" } }));
		assert.equal(await detectTestCommand(directory), "npm run test:unit");

		await writeFile(join(directory, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		assert.equal(await detectTestCommand(directory), "npm test");

		await writeFile(
			join(directory, "package.json"),
			JSON.stringify({ packageManager: "pnpm@9.0.0", scripts: { test: "vitest run" } }),
		);
		assert.equal(await detectTestCommand(directory), "pnpm test");

		await rm(join(directory, "package.json"));
		assert.equal(await detectTestCommand(directory), undefined);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("parses node:test, vitest and jest summaries", () => {
	assert.deepEqual(parseTestCounts("ℹ tests 3\nℹ pass 2\nℹ fail 1\nℹ skipped 1"), {
		passed: 2,
		failed: 1,
		skipped: 1,
	});
	assert.deepEqual(parseTestCounts(" Tests  5 passed | 1 failed | 2 skipped (8)"), {
		passed: 5,
		failed: 1,
		skipped: 2,
	});
	assert.deepEqual(parseTestCounts("Tests:       4 passed, 4 total"), { passed: 4, failed: 0, skipped: 0 });
	assert.equal(parseTestCounts("no summary here"), undefined);
});

test("collects failing test lines", () => {
	const output = ["✔ ok", "✖ first failure", "  AssertionError: nope", "Error: boom"].join("\n");
	assert.deepEqual(failureLines(output), ["✖ first failure", "AssertionError: nope", "Error: boom"]);
});

test("runs a real command and reports exit code, duration and output", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-test-runner-run-"));
	try {
		const ok = await runCommand("node -e \"console.log('done')\"", { cwd: directory });
		assert.equal(ok.exitCode, 0);
		assert.match(ok.output, /done/u);
		assert.ok(ok.durationMs >= 0);

		const failing = await runCommand('node -e "process.exit(3)"', { cwd: directory });
		assert.equal(failing.exitCode, 3);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("a tracked test run appears as a task with its output", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-test-runner-task-"));
	try {
		await mkdir(join(directory, "test"), { recursive: true });
		await writeFile(
			join(directory, "test", "sample.test.mjs"),
			"import { test } from 'node:test';\ntest('ok', () => {});\n",
		);
		await writeFile(join(directory, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		const tasks = new TaskRegistry();
		const tool = createTaskTrackedTestTool({
			tool: createTestRunnerTool({ cwd: directory }),
			tasks,
			sessionId: "session",
			cwd: directory,
		});
		const result = await tool.execute({}, { cwd: directory } as never);
		assert.equal(result.isError, false);

		const [task] = tasks.list("session");
		assert.ok(task);
		assert.equal(task.kind, "test");
		assert.equal(task.label, "npm test");
		assert.equal(task.status, "succeeded");
		assert.match(tasks.output("session", task.id, 0).data, /通过 1/u);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("the tool runs detected tests and summarises the result", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-test-runner-tool-"));
	try {
		await mkdir(join(directory, "test"), { recursive: true });
		await writeFile(
			join(directory, "test", "sample.test.mjs"),
			"import { test } from 'node:test';\ntest('ok', () => {});\n",
		);
		await writeFile(join(directory, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		const tool = createTestRunnerTool({ cwd: directory });
		const result = await tool.execute({}, { cwd: directory } as never);
		assert.equal(result.isError, false);
		assert.match(result.content, /通过 1/u);
		assert.match(result.content, /结果：成功/u);

		const missing = createTestRunnerTool({ cwd: join(directory, "missing") });
		const empty = await missing.execute({}, { cwd: directory } as never);
		assert.equal(empty.isError, true);
		assert.match(empty.content, /未找到测试命令/u);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
