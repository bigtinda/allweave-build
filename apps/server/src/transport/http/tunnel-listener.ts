import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";

export const TUNNEL_HEADER = "x-allweave-tunnel";

export interface TunnelListener {
	port: number;
	close(): Promise<void>;
}

/**
 * Second loopback listener used only by the tunnel sidecar.
 *
 * Requests arriving here are marked as tunneled before Fastify sees them, so
 * `RemoteAccess` never treats a relayed visitor as a trusted local client. The
 * marker is set by this server, not copied from the visitor, and the listener
 * never binds a public interface.
 */
export async function startTunnelListener(app: FastifyInstance): Promise<TunnelListener> {
	const server: Server = createServer((request, response) => {
		request.headers[TUNNEL_HEADER] = "1";
		app.routing(request, response);
	});
	server.on("upgrade", (request, socket, head) => {
		request.headers[TUNNEL_HEADER] = "1";
		app.server.emit("upgrade", request, socket, head);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Tunnel listener did not bind a TCP port");
	return {
		port: address.port,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}
