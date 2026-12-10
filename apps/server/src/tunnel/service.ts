import { type ChildProcess, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface TunnelStatus {
	enabled: boolean;
	state: "disabled" | "starting" | "online" | "error";
	url?: string;
	message?: string;
}

interface StoredTunnel {
	enabled: boolean;
}

const READY_TIMEOUT_MS = 120_000;
const RESTART_DELAY_MS = 10_000;

/**
 * Owns the OpenTunnel sidecar.
 *
 * The main server never imports the tunnel client. The sidecar creates or
 * reattaches a blind TLS tunnel and forwards its public HTTPS hostname to the
 * auth-required loopback listener, so no VPN or port forwarding is needed.
 */
export class TunnelService {
	private readonly directory: string;
	private child?: ChildProcess;
	private enabled = false;
	private state: TunnelStatus["state"] = "disabled";
	private url?: string;
	private message?: string;
	private targetPort = 0;
	private restart?: NodeJS.Timeout;
	private stopped = true;

	constructor(options: { directory: string }) {
		this.directory = options.directory;
	}

	private get configPath(): string {
		return join(this.directory, "remote-tunnel.json");
	}

	async load(): Promise<void> {
		try {
			const stored = JSON.parse(await readFile(this.configPath, "utf8")) as Partial<StoredTunnel>;
			this.enabled = stored.enabled === true;
		} catch {
			this.enabled = false;
		}
	}

	status(): TunnelStatus {
		return {
			enabled: this.enabled,
			state: this.state,
			...(this.url ? { url: this.url } : {}),
			...(this.message ? { message: this.message } : {}),
		};
	}

	async restore(port: number): Promise<void> {
		this.targetPort = port;
		if (this.enabled) this.start();
	}

	async setEnabled(enabled: boolean): Promise<TunnelStatus> {
		this.enabled = enabled;
		await writeFile(this.configPath, `${JSON.stringify({ enabled }, null, 2)}\n`, { mode: 0o600 });
		if (enabled) this.start();
		else await this.stopChild();
		return this.status();
	}

	/** Called once the auth-required listener is ready. */
	start(): void {
		if (!this.enabled || this.child || this.targetPort < 1) return;
		this.stopped = false;
		this.state = "starting";
		delete this.message;
		const child = spawn(
			process.execPath,
			["--import", "./scripts/source-resolver.ts", "./apps/server/src/tunnel/worker.ts"],
			{
				cwd: process.cwd(),
				stdio: ["ignore", "pipe", "pipe"],
				env: {
					...process.env,
					XDG_DATA_HOME: join(this.directory, "tunnel"),
					ALLWEAVE_TUNNEL_TARGET_PORT: String(this.targetPort),
				},
			},
		);
		this.child = child;
		let buffer = "";
		let ready = false;
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			buffer += chunk;
			let index = buffer.indexOf("\n");
			while (index >= 0) {
				const line = buffer.slice(0, index).trim();
				buffer = buffer.slice(index + 1);
				index = buffer.indexOf("\n");
				if (!line.startsWith("TUNNEL ")) continue;
				try {
					const message = JSON.parse(line.slice("TUNNEL ".length)) as {
						type?: string;
						url?: string;
						message?: string;
					};
					if (message.type === "ready" && message.url) {
						ready = true;
						this.state = "online";
						this.url = message.url;
						delete this.message;
					}
					if (message.type === "error") {
						this.state = "error";
						this.message = message.message ?? "隧道连接失败";
					}
				} catch {
					// Ignore malformed sidecar output.
				}
			}
		});
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => {
			this.message = chunk.trim().slice(-500) || this.message;
		});
		const timer = setTimeout(() => {
			if (ready || this.child !== child) return;
			this.state = "error";
			this.message = "隧道连接超时";
			child.kill();
		}, READY_TIMEOUT_MS);
		timer.unref();
		child.once("exit", (code) => {
			clearTimeout(timer);
			if (this.child !== child) return;
			this.child = undefined;
			this.url = undefined;
			if (!this.enabled || this.stopped) {
				this.state = "disabled";
				return;
			}
			if (!ready) {
				this.state = "error";
				this.message = `隧道进程退出（${code ?? "signal"}），${Math.round(RESTART_DELAY_MS / 1000)} 秒后重试`;
			} else {
				this.state = "starting";
				this.message = "隧道断开，正在重连";
			}
			this.restart = setTimeout(() => {
				this.restart = undefined;
				this.start();
			}, RESTART_DELAY_MS);
			this.restart.unref();
		});
		child.once("error", (error) => {
			this.state = "error";
			this.message = error.message;
		});
	}

	async stop(): Promise<void> {
		this.stopped = true;
		this.enabled = false;
		if (this.restart) clearTimeout(this.restart);
		this.restart = undefined;
		await this.stopChild();
	}

	private async stopChild(): Promise<void> {
		const child = this.child;
		this.child = undefined;
		this.url = undefined;
		this.state = "disabled";
		delete this.message;
		if (!child) return;
		child.kill("SIGTERM");
		await new Promise<void>((resolve) => {
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
				resolve();
			}, 5_000);
			timer.unref();
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}

	/** Called from the server shutdown path: keep the persisted preference. */
	async shutdown(): Promise<void> {
		this.stopped = true;
		if (this.restart) clearTimeout(this.restart);
		this.restart = undefined;
		await this.stopChild();
	}
}
