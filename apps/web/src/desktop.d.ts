interface AllWeaveDesktopBridge {
	minimize(): Promise<void>;
	toggleMaximize(): Promise<void>;
	close(): Promise<void>;
	isMaximized(): Promise<boolean>;
	connectRemote(options: { url: string; code: string }): Promise<void>;
}

interface Window {
	allweaveDesktop?: AllWeaveDesktopBridge;
}
