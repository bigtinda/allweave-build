interface AllWeaveDesktopBridge {
	minimize(): Promise<void>;
	toggleMaximize(): Promise<void>;
	close(): Promise<void>;
	isMaximized(): Promise<boolean>;
}

interface Window {
	allweaveDesktop?: AllWeaveDesktopBridge;
}
