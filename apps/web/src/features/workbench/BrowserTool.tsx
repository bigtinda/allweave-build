import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw } from "lucide-react";
import { type FormEvent, useState } from "react";

const EXAMPLES = ["http://127.0.0.1:5173", "https://example.com"];

function normalize(value: string): string {
	const trimmed = value.trim();
	if (!trimmed) return "";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (/^localhost(?::\d+)?(?:\/|$)/i.test(trimmed) || /^127\.0\.0\.1(?::\d+)?(?:\/|$)/i.test(trimmed)) {
		return `http://${trimmed}`;
	}
	return `https://${trimmed}`;
}

export function BrowserTool() {
	const [input, setInput] = useState("");
	const [url, setUrl] = useState("");
	const [history, setHistory] = useState<string[]>([]);
	const [cursor, setCursor] = useState(-1);
	const [reloadKey, setReloadKey] = useState(0);

	const go = (target: string, push = true) => {
		const next = normalize(target);
		if (!next) return;
		setUrl(next);
		setInput(next);
		setReloadKey((key) => key + 1);
		if (push) {
			const nextHistory = [...history.slice(0, cursor + 1), next];
			setHistory(nextHistory);
			setCursor(nextHistory.length - 1);
		}
	};

	const submit = (event: FormEvent) => {
		event.preventDefault();
		go(input);
	};

	const back = () => {
		if (cursor <= 0) return;
		const nextCursor = cursor - 1;
		setCursor(nextCursor);
		setUrl(history[nextCursor] ?? "");
		setInput(history[nextCursor] ?? "");
		setReloadKey((key) => key + 1);
	};

	const forward = () => {
		if (cursor >= history.length - 1) return;
		const nextCursor = cursor + 1;
		setCursor(nextCursor);
		setUrl(history[nextCursor] ?? "");
		setInput(history[nextCursor] ?? "");
		setReloadKey((key) => key + 1);
	};

	return (
		<div className="browser-tool">
			<form className="browser-toolbar" onSubmit={submit}>
				<button type="button" className="icon-btn" aria-label="后退" disabled={cursor <= 0} onClick={back}>
					<ArrowLeft size={14} />
				</button>
				<button
					type="button"
					className="icon-btn"
					aria-label="前进"
					disabled={cursor >= history.length - 1}
					onClick={forward}
				>
					<ArrowRight size={14} />
				</button>
				<button
					type="button"
					className="icon-btn"
					aria-label="刷新"
					disabled={!url}
					onClick={() => setReloadKey((key) => key + 1)}
				>
					<RotateCw size={13} />
				</button>
				<label className="browser-address">
					<Globe size={12} />
					<input
						value={input}
						onChange={(event) => setInput(event.target.value)}
						placeholder="输入网址，例如 example.com"
						spellCheck={false}
						aria-label="网址"
					/>
				</label>
				<button type="submit" className="btn btn--secondary btn--sm browser-go">
					打开
				</button>
				<button
					type="button"
					className="icon-btn"
					aria-label="在外部浏览器打开"
					disabled={!url}
					onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
				>
					<ExternalLink size={13} />
				</button>
			</form>
			<div className="browser-surface">
				{url ? (
					<iframe
						key={`${url}:${reloadKey}`}
						className="browser-frame"
						src={url}
						title={`网页 ${url}`}
						referrerPolicy="no-referrer"
						sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
					/>
				) : (
					<div className="browser-home">
						<div className="browser-home__mark">
							<Globe size={28} />
						</div>
						<div className="browser-home__title">内置浏览器</div>
						<div className="browser-home__text">
							在应用内打开文档、预览本地服务，或查看与当前会话相关的网页。 部分站点可能不允许被嵌入。
						</div>
						<div className="browser-home__examples">
							{EXAMPLES.map((example) => (
								<button type="button" key={example} className="browser-example" onClick={() => go(example)}>
									<Globe size={11} />
									{example}
								</button>
							))}
						</div>
					</div>
				)}
			</div>
			<div className="browser-status">
				<span>{url || "未打开页面"}</span>
				<span>沙箱预览 · 外部链接在系统浏览器打开</span>
			</div>
		</div>
	);
}
