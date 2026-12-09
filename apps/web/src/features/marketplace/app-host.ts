import {
	AppBridge,
	McpUiToolResultNotificationSchema,
	PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import type { McpAppView } from "../../../../shared/src/marketplace.ts";
import { api, errorMessage } from "../../services/api.ts";
import "./app-host.css";

const id = location.hash.slice(1);
const status = document.getElementById("status");
const container = document.getElementById("app");
let bridge: AppBridge | undefined;
let currentView: McpAppView | undefined;

async function start(): Promise<void> {
	if (!/^[0-9a-f-]{36}$/u.test(id) || !container) throw new Error("无效的交互应用");
	const view = await api<McpAppView>(`/marketplace/apps/${id}`);
	currentView = view;
	const sandbox = new URL(view.sandboxUrl);
	sandbox.searchParams.set("host", location.origin);
	const frame = document.createElement("iframe");
	frame.title = view.tool.title ?? view.tool.name;
	frame.sandbox.add("allow-scripts", "allow-same-origin");
	frame.referrerPolicy = "no-referrer";
	container.appendChild(frame);
	const appBridge = new AppBridge(
		null,
		{ name: "AllWeave Build", version: "1.2.1" },
		{ serverTools: {}, serverResources: {}, openLinks: {} },
		{
			hostContext: {
				theme: "light",
				platform: "web",
				displayMode: "inline",
				availableDisplayModes: ["inline"],
				locale: navigator.language,
				containerDimensions: { maxHeight: 2400 },
			},
		},
	);
	bridge = appBridge;
	appBridge.oncalltool = async (params) => {
		if (
			!window.confirm(
				`允许应用调用工具「${params.name}」？\n\n${JSON.stringify(params.arguments ?? {}, null, 2).slice(0, 5000)}`,
			)
		) {
			return { content: [{ type: "text", text: "用户拒绝了此次工具调用" }], isError: true };
		}
		return api(`/marketplace/apps/${id}/call`, { name: params.name, arguments: params.arguments ?? {} });
	};
	appBridge.onreadresource = (params) => api(`/marketplace/apps/${id}/resource`, { uri: params.uri });
	appBridge.onopenlink = async ({ url }) => {
		const parsed = new URL(url);
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("链接协议不受支持");
		if (window.confirm(`打开外部链接？\n${parsed.href}`)) window.open(parsed.href, "_blank", "noopener,noreferrer");
		return {};
	};
	appBridge.onsizechange = ({ height }) => {
		if (height !== undefined && Number.isFinite(height))
			frame.style.height = `${Math.max(180, Math.min(height, 2400))}px`;
	};
	appBridge.oninitialized = () => {
		if (status) status.hidden = true;
		void appBridge.sendToolInput({ arguments: view.input });
		void appBridge.sendToolResult(
			McpUiToolResultNotificationSchema.parse({
				jsonrpc: "2.0",
				method: "ui/notifications/tool-result",
				params: view.result,
			}).params,
		);
	};
	appBridge.onsandboxready = () => {
		void appBridge.sendSandboxResourceReady({ html: view.html, csp: view.csp });
	};
	await appBridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
	frame.src = sandbox.href;
}

window.addEventListener("pagehide", () => {
	void bridge
		?.teardownResource({})
		.catch(() => undefined)
		.finally(() => bridge?.close());
	if (currentView) void fetch(`/api/marketplace/apps/${id}`, { method: "DELETE", keepalive: true });
});
void start().catch((error) => {
	if (status) status.textContent = errorMessage(error);
});
