import {
	CapacitorBarcodeScanner,
	CapacitorBarcodeScannerAndroidScanningLibrary,
	CapacitorBarcodeScannerTypeHint,
} from "@capacitor/barcode-scanner";
import { Capacitor } from "@capacitor/core";

const form = document.getElementById("connect");
const input = document.getElementById("server");
const scan = document.getElementById("scan");
const saved = localStorage.getItem("allweave.server");
if (saved) input.value = saved;

function normalize(value) {
	let text = value.trim();
	if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
	return new URL(text).toString();
}

function connect(value) {
	try {
		const url = normalize(value);
		localStorage.setItem("allweave.server", url);
		location.href = url;
	} catch {
		input.setCustomValidity("请输入有效的地址，例如 http://192.168.1.10:8787");
		input.reportValidity();
		input.setCustomValidity("");
	}
}

form.addEventListener("submit", (event) => {
	event.preventDefault();
	connect(input.value);
});

document.getElementById("clear").addEventListener("click", () => {
	localStorage.removeItem("allweave.server");
	input.value = "";
	input.focus();
});

if (Capacitor.isNativePlatform()) {
	scan.hidden = false;
	scan.addEventListener("click", async () => {
		try {
			const result = await CapacitorBarcodeScanner.scanBarcode({
				hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
				scanInstructions: "将主机上的配对二维码放入取景框",
				scanButton: false,
				scanText: "扫描二维码",
				cancelButtonAccessibilityLabel: "取消扫描",
				android: { scanningLibrary: CapacitorBarcodeScannerAndroidScanningLibrary.MLKIT },
			});
			if (result.ScanResult) connect(result.ScanResult);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (!/cancel/iu.test(message)) window.alert(`扫描失败：${message}`);
		}
	});
}
