import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configuredRoots, createApp } from "./bootstrap/create-app.ts";
import { startTunnelListener } from "./transport/http/tunnel-listener.ts";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const port = Number(process.env.ALLWEAVE_PORT ?? 8787);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid ALLWEAVE_PORT");
const dataDirectory = resolve(process.env.ALLWEAVE_DATA_DIR ?? resolve(repository, ".allweave"));
const { app, remote, tunnel } = await createApp({
	roots: configuredRoots(repository),
	port,
	directory: dataDirectory,
});
await app.listen({ host: remote.host, port });
const tunnelListener = await startTunnelListener(app);
await tunnel.restore(tunnelListener.port);
if (process.env.ALLWEAVE_DESKTOP === "1") {
	process.stdout.write(`\nAllWeave Build desktop backend ready at http://127.0.0.1:${port}\n`);
	if (remote.isEnabled()) process.stdout.write(`Remote access: ${remote.urls().join(", ")}\n`);
	process.stdout.write("\n");
} else {
	process.stdout.write(
		`\nAllWeave Build: http://127.0.0.1:5173\nProduction frontend (after build): http://127.0.0.1:${port}\n`,
	);
	if (remote.isEnabled()) process.stdout.write(`Remote access (pair from settings): ${remote.urls().join(", ")}\n`);
	process.stdout.write("\n");
}
const shutdown = () => {
	void tunnel
		.shutdown()
		.then(() => tunnelListener.close())
		.then(() => app.close())
		.then(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
