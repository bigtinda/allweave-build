import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpError } from "../src/security.ts";
import { TerminalService } from "../src/sessions/terminal.ts";

async function waitForIdle(service: TerminalService, sessionId: string, runId: string): Promise<string> {
	const deadline = Date.now() + 10_000;
	let offset = 0;
	let output = "";
	while (Date.now() < deadline) {
		const chunk = service.read(sessionId, runId, offset);
		output += chunk.data;
		offset = chunk.nextOffset;
		if (!chunk.running) return output;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error("terminal command did not finish in time");
}

test("streams command output and reports the exit code", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-terminal-"));
	const service = new TerminalService();
	try {
		const run = service.start("session", directory, "node -e \"console.log('first');console.error('second')\"");
		assert.equal(run.running, true);
		const output = await waitForIdle(service, "session", run.id);
		assert.match(output, /first/u);
		assert.match(output, /second/u);
		const final = service.read("session", run.id, 0);
		assert.equal(final.running, false);
		assert.equal(final.exitCode, 0);
	} finally {
		service.closeAll();
		await rm(directory, { recursive: true, force: true });
	}
});

test("reads only the new output after an offset", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-terminal-offset-"));
	const service = new TerminalService();
	try {
		const run = service.start("session", directory, "node -e \"console.log('abc')\"");
		await waitForIdle(service, "session", run.id);
		const first = service.read("session", run.id, 0);
		assert.match(first.data, /abc/u);
		const second = service.read("session", run.id, first.nextOffset);
		assert.equal(second.data, "");
		assert.equal(second.nextOffset, first.nextOffset);
	} finally {
		service.closeAll();
		await rm(directory, { recursive: true, force: true });
	}
});

test("kills a running command and rejects invalid requests", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-terminal-kill-"));
	const service = new TerminalService();
	try {
		const run = service.start("session", directory, 'node -e "setTimeout(() => {}, 60000)"');
		const killed = service.kill("session", run.id);
		assert.equal(killed.killed, true);
		await waitForIdle(service, "session", run.id);

		assert.throws(
			() => service.start("session", directory, "   "),
			(error: unknown) => error instanceof HttpError && error.statusCode === 400,
		);
		assert.throws(
			() => service.read("other-session", run.id),
			(error: unknown) => error instanceof HttpError && error.statusCode === 404,
		);
	} finally {
		service.closeAll();
		await rm(directory, { recursive: true, force: true });
	}
});

test("one running command per session", async () => {
	const directory = await mkdtemp(join(tmpdir(), "allweave-terminal-single-"));
	const service = new TerminalService();
	try {
		service.start("session", directory, 'node -e "setTimeout(() => {}, 60000)"');
		assert.throws(
			() => service.start("session", directory, 'node -e "0"'),
			(error: unknown) => error instanceof HttpError && error.statusCode === 409,
		);
	} finally {
		service.closeAll();
		await rm(directory, { recursive: true, force: true });
	}
});
