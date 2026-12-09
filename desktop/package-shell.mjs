import { build } from "esbuild";
import { packager } from "@electron/packager";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./", import.meta.url));
const config = JSON.parse(await readFile(join(root, "desktop.json"), "utf8"));
const args = process.argv.slice(2);
function argument(name, fallback) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : fallback;
}
const platform = argument("--platform", "win32");
if (platform !== "win32" && platform !== "linux") throw new Error(`Unsupported desktop platform: ${platform}`);
const arch = argument("--arch", "x64");
const electronVersion = "45.2.1";
const electronZipDir = join(root, "dist", "electron-cache");
const localElectronZip = join(electronZipDir, `electron-v${electronVersion}-${platform}-${arch}.zip`);
const source = join(root, "dist", "shell-source");
await mkdir(source, { recursive: true });
await build({
	entryPoints: [join(root, "src/main.ts"), join(root, "src/preload.ts")],
	outdir: source,
	bundle: true,
	platform: "node",
	format: "cjs",
	outExtension: { ".js": ".cjs" },
	external: ["electron"],
	target: "node22",
});
await writeFile(join(source, "package.json"), JSON.stringify(config));
const output = resolve(argument("--out", join(root, "dist", platform === "linux" ? "electron-linux" : "electron")));
await packager({
	dir: source,
	out: output,
	name: "AllWeaveBuild",
	executableName: "AllWeaveBuild",
	platform,
	arch,
	electronVersion,
	appVersion: config.version,
	buildVersion: config.version,
	...(platform === "win32" ? { icon: join(root, "icons/icon.ico") } : { icon: join(root, "icons/icon-256.png") }),
	overwrite: true,
	asar: true,
	...(platform === "win32" ? { win32metadata: { ProductName: config.productName, FileDescription: config.productName } } : {}),
	download: { cacheRoot: join(root, "dist", "electron-download-cache") },
	...(existsSync(localElectronZip) ? { electronZipDir } : {}),
});
