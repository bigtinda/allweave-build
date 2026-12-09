import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef, useState } from "react";

export function clampPaneWidth(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), Math.max(min, max));
}

export function useStoredPaneWidth(key: string, initial: number): [number, (width: number) => void] {
	const [width, setWidth] = useState(() => {
		try {
			const value = Number(localStorage.getItem(`build.pane.${key}`));
			return Number.isFinite(value) && value > 0 ? value : initial;
		} catch {
			return initial;
		}
	});
	const update = (next: number) => {
		setWidth(next);
		try {
			localStorage.setItem(`build.pane.${key}`, String(Math.round(next)));
		} catch {
			// Storage may be unavailable; the pane still works for this session.
		}
	};
	return [width, update];
}

export function useStoredPaneOpen(key: string, initial: boolean): [boolean, (open: boolean) => void] {
	const [open, setOpen] = useState(() => {
		try {
			const value = localStorage.getItem(`build.pane.open.${key}`);
			return value === null ? initial : value === "1";
		} catch {
			return initial;
		}
	});
	const update = (next: boolean) => {
		setOpen(next);
		try {
			localStorage.setItem(`build.pane.open.${key}`, next ? "1" : "0");
		} catch {
			// Storage may be unavailable; the pane still works for this session.
		}
	};
	return [open, update];
}

export function useElementWidth<T extends HTMLElement>(ref: RefObject<T | null>): number {
	const [width, setWidth] = useState(0);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		setWidth(element.clientWidth);
		const observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			if (entry) setWidth(entry.contentRect.width);
		});
		observer.observe(element);
		const onResize = () => setWidth(ref.current?.clientWidth ?? 0);
		window.addEventListener("resize", onResize);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", onResize);
		};
	}, [ref]);
	return width;
}

export function PaneResizer({
	side,
	width,
	min,
	max,
	onResize,
	onReset,
	label,
}: {
	side: "left" | "right";
	width: number;
	min: number;
	max: number;
	onResize: (width: number) => void;
	onReset?: () => void;
	label: string;
}) {
	const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
	const [dragging, setDragging] = useState(false);
	const start = (event: ReactPointerEvent<HTMLHRElement>) => {
		event.preventDefault();
		dragRef.current = { startX: event.clientX, startWidth: width };
		setDragging(true);
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const move = (event: ReactPointerEvent<HTMLHRElement>) => {
		const drag = dragRef.current;
		if (!drag) return;
		const delta = event.clientX - drag.startX;
		onResize(clampPaneWidth(drag.startWidth + (side === "left" ? delta : -delta), min, max));
	};
	const end = () => {
		dragRef.current = null;
		setDragging(false);
	};
	return (
		<hr
			className={`pane-resizer pane-resizer--${side} ${dragging ? "pane-resizer--active" : ""}`}
			style={side === "left" ? { left: width - 3 } : { right: width - 3 }}
			tabIndex={0}
			aria-orientation="vertical"
			aria-label={label}
			aria-valuenow={Math.round(width)}
			aria-valuemin={min}
			aria-valuemax={max}
			onPointerDown={start}
			onPointerMove={move}
			onPointerUp={end}
			onPointerCancel={end}
			onDoubleClick={onReset}
			onKeyDown={(event) => {
				if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
				event.preventDefault();
				const direction = event.key === "ArrowRight" ? 1 : -1;
				const delta = side === "left" ? direction * 16 : direction * -16;
				onResize(clampPaneWidth(width + delta, min, max));
			}}
		/>
	);
}
