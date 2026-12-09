import { useEffect, useRef } from "react";
import { watchWorkspace } from "../services/api.ts";

/** Re-run the callback when the workspace reports a file change, throttled to 400 ms. */
export function useWorkspaceEvents(workspaceId: string | undefined, onChange: () => void): void {
	const callback = useRef(onChange);
	callback.current = onChange;
	useEffect(() => {
		if (!workspaceId) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const unsubscribe = watchWorkspace(workspaceId, () => {
			if (timer) return;
			timer = setTimeout(() => {
				timer = undefined;
				callback.current();
			}, 400);
		});
		return () => {
			if (timer) clearTimeout(timer);
			unsubscribe();
		};
	}, [workspaceId]);
}
