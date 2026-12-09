import { spawn } from "node:child_process";

/**
 * Opens a URL in the user's default browser. Only http(s) URLs are accepted, so
 * a compromised manifest cannot launch an arbitrary command through this path.
 */
export async function openExternal(url: string): Promise<void> {
	const parsed = new URL(url);
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("unsupported URL protocol");
	const command =
		process.platform === "win32"
			? { file: "cmd", args: ["/c", "start", "", url] }
			: process.platform === "darwin"
				? { file: "open", args: [url] }
				: { file: "xdg-open", args: [url] };
	await new Promise<void>((resolve, reject) => {
		const child = spawn(command.file, command.args, { stdio: "ignore", detached: true, windowsHide: true });
		child.once("error", reject);
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}
