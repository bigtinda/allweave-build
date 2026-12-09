import { HttpError } from "../security.ts";

export type MarketFetch = typeof fetch;

export async function download(url: string, fetcher: MarketFetch, maximumBytes = 4 * 1024 * 1024): Promise<Buffer> {
	const response = await fetcher(url, {
		headers: { Accept: "application/vnd.github+json", "User-Agent": "AllWeave-Build" },
		redirect: "error",
		signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok) throw new HttpError(502, `插件来源请求失败（${response.status}）`);
	if (Number(response.headers.get("content-length")) > maximumBytes) throw new HttpError(413, "插件来源响应过大");
	if (!response.body) throw new HttpError(502, "插件来源没有返回内容");
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let bytes = 0;
	try {
		for (;;) {
			const result = await reader.read();
			if (result.done) break;
			bytes += result.value.byteLength;
			if (bytes > maximumBytes) throw new HttpError(413, "插件来源响应过大");
			chunks.push(result.value);
		}
	} finally {
		await reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
	return Buffer.concat(chunks);
}

export async function downloadJson(url: string, fetcher: MarketFetch): Promise<unknown> {
	try {
		return JSON.parse((await download(url, fetcher)).toString("utf8"));
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(502, "插件来源返回了无效的 JSON");
	}
}
