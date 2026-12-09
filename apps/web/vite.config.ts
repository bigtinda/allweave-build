import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [react()],
	resolve: {
		alias: {
			"@allweave/protocol": fileURLToPath(new URL("../../packages/protocol/src/index.ts", import.meta.url)),
		},
	},
	build: {
		manifest: true,
		rollupOptions: {
			input: {
				main: fileURLToPath(new URL("./index.html", import.meta.url)),
				mcpApp: fileURLToPath(new URL("./mcp-app.html", import.meta.url)),
			},
		},
	},
	server: {
		port: 5173,
		strictPort: true,
		watch: {
			ignored: ["**/.*.tmpdir/**", "**/*.tmpdir/**", "**/.git/**"],
		},
		proxy: {
			"/api": "http://127.0.0.1:8787",
			"/ws": { target: "ws://127.0.0.1:8787", ws: true },
		},
	},
});
