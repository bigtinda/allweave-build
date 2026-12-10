import { create } from "@opentunnel/client/promise";

/**
 * Sidecar process for the optional OpenTunnel bridge.
 *
 * Kept out of the main server so the Effect runtime and the tunnel client are
 * only loaded when remote access is enabled, and a tunnel failure cannot take
 * the workbench down.
 */

const target = Number(process.env.ALLWEAVE_TUNNEL_TARGET_PORT ?? "");
if (!Number.isInteger(target) || target < 1 || target > 65_535) {
	console.error("ALLWEAVE_TUNNEL_TARGET_PORT is missing or invalid");
	process.exit(1);
}

function report(value: Record<string, unknown>): void {
	process.stdout.write(`TUNNEL ${JSON.stringify(value)}\n`);
}

const api = process.env.ALLWEAVE_TUNNEL_API?.trim() || undefined;
const client = create(api ? { api } : {});
const controller = new AbortController();
const close = (): void => {
	controller.abort();
};
process.once("SIGTERM", close);
process.once("SIGINT", close);

try {
	const connection = await client.tunnel.connect({
		routes: { "@": `127.0.0.1:${target}` },
		signal: controller.signal,
		onEvent: (event) => {
			if (event.type === "connected") report({ type: "event", state: "connected" });
			if (event.type === "route-conflict") report({ type: "event", state: "route-conflict" });
		},
	});
	const url = connection.urls["@"] ?? Object.values(connection.urls)[0];
	report({ type: "ready", url, hostname: connection.tunnel.hostname });
	await connection.closed;
} catch (error) {
	if (!controller.signal.aborted) {
		report({ type: "error", message: error instanceof Error ? error.message : String(error) });
		process.exitCode = 1;
	}
} finally {
	await client.dispose().catch(() => undefined);
}
