import MuiModal from "@mui/material/Modal";
import MuiPopover, { type PopoverActions } from "@mui/material/Popover";
import MuiTooltip from "@mui/material/Tooltip";
import { X } from "lucide-react";
import {
	type ButtonHTMLAttributes,
	createContext,
	type InputHTMLAttributes,
	type ReactNode,
	useCallback,
	useContext,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "dark" | "danger" | "danger-solid";

export function Button({
	variant = "secondary",
	size,
	block,
	className,
	type = "button",
	children,
	...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
	variant?: ButtonVariant;
	size?: "sm" | "lg";
	block?: boolean;
}) {
	return (
		<button
			type={type}
			className={["btn", `btn--${variant}`, size ? `btn--${size}` : "", block ? "btn--block" : "", className ?? ""]
				.filter(Boolean)
				.join(" ")}
			{...rest}
		>
			{children}
		</button>
	);
}

export function IconButton({
	label,
	active,
	bordered,
	size = "md",
	className,
	children,
	...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
	label: string;
	active?: boolean;
	bordered?: boolean;
	size?: "md" | "sm" | "xs";
}) {
	const button = (
		<button
			type="button"
			aria-label={label}
			className={[
				"icon-btn",
				active ? "icon-btn--active" : "",
				bordered ? "icon-btn--bordered" : "",
				size === "sm" ? "icon-btn--sm" : size === "xs" ? "icon-btn--xs" : "",
				className ?? "",
			]
				.filter(Boolean)
				.join(" ")}
			{...rest}
		>
			{children}
		</button>
	);
	if (size === "xs") return button;
	return <Tooltip label={label}>{button}</Tooltip>;
}

export function Kbd({ children }: { children: ReactNode }) {
	return <kbd className="kbd">{children}</kbd>;
}

export function Spinner() {
	return <span className="spinner" aria-hidden="true" />;
}

export function LoadingLine({ label = "加载中" }: { label?: string }) {
	return (
		<div className="loading-line">
			<Spinner />
			<span>{label}</span>
		</div>
	);
}

export function EmptyState({
	icon,
	title,
	hint,
	action,
}: {
	icon?: ReactNode;
	title: string;
	hint?: string;
	action?: ReactNode;
}) {
	return (
		<div className="empty">
			{icon}
			<div className="empty__title">{title}</div>
			{hint ? <div className="empty__hint">{hint}</div> : null}
			{action}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Tooltip                                                             */
/* ------------------------------------------------------------------ */

export function Tooltip({
	label,
	children,
	side = "bottom",
}: {
	label: string;
	children: ReactNode;
	side?: "bottom" | "top";
}) {
	return (
		<MuiTooltip
			title={label}
			placement={side}
			enterDelay={380}
			enterNextDelay={380}
			describeChild
			disableInteractive
			slotProps={{
				tooltip: { className: "tip", style: { position: "relative", margin: 0, fontSize: 10.5 } },
				popper: { style: { zIndex: 130 } },
			}}
		>
			<span className="tip-anchor">{children}</span>
		</MuiTooltip>
	);
}

/* ------------------------------------------------------------------ */
/* Popover                                                             */
/* ------------------------------------------------------------------ */

export interface PopoverProps {
	open: boolean;
	onClose: () => void;
	anchor: React.RefObject<HTMLElement | null>;
	children: ReactNode;
	align?: "start" | "end";
	width?: number;
	offset?: number;
	className?: string;
}

export function Popover({
	open,
	onClose,
	anchor,
	children,
	align = "start",
	width,
	offset = 6,
	className,
}: PopoverProps) {
	const action = useRef<PopoverActions>(null);
	const panel = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!open) return;
		const observer = new ResizeObserver(() => action.current?.updatePosition());
		if (panel.current) observer.observe(panel.current);
		return () => observer.disconnect();
	}, [open]);
	const horizontal = align === "start" ? "left" : "right";
	return (
		<MuiPopover
			open={open}
			onClose={onClose}
			anchorEl={() => anchor.current}
			action={action}
			anchorOrigin={{ vertical: "bottom", horizontal }}
			transformOrigin={{ vertical: -offset, horizontal }}
			marginThreshold={8}
			transitionDuration={0}
			disableScrollLock
			style={{ zIndex: 100 }}
			slotProps={{
				paper: {
					ref: panel,
					className: `pop ${className ?? ""}`,
					role: "dialog",
					style: {
						width,
						background: "var(--surface)",
						color: "var(--text)",
						boxShadow: "var(--shadow-pop)",
						borderRadius: "var(--radius-lg)",
						maxHeight: "calc(100vh - 16px)",
					},
				},
			}}
		>
			{children}
		</MuiPopover>
	);
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

export function Modal({
	open,
	onClose,
	title,
	subtitle,
	children,
	footer,
	width = 480,
}: {
	open: boolean;
	onClose: () => void;
	title: ReactNode;
	subtitle?: ReactNode;
	children?: ReactNode;
	footer?: ReactNode;
	width?: number;
}) {
	const titleId = useId();
	const descriptionId = useId();
	return (
		<MuiModal
			open={open}
			onClose={onClose}
			hideBackdrop
			style={{ zIndex: 90 }}
			className="modal-backdrop"
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				className="modal"
				style={{ width }}
				role="dialog"
				aria-modal="true"
				tabIndex={-1}
				aria-labelledby={titleId}
				aria-describedby={subtitle ? descriptionId : undefined}
			>
				<div className="modal__head">
					<div>
						<div id={titleId} className="modal__title">
							{title}
						</div>
						{subtitle ? (
							<div id={descriptionId} className="modal__subtitle">
								{subtitle}
							</div>
						) : null}
					</div>
					<IconButton label="关闭" size="sm" onClick={onClose}>
						<X size={14} />
					</IconButton>
				</div>
				{children ? <div className="modal__body">{children}</div> : null}
				{footer ? <div className="modal__foot">{footer}</div> : null}
			</div>
		</MuiModal>
	);
}

/* ------------------------------------------------------------------ */
/* Checkbox / radio                                                    */
/* ------------------------------------------------------------------ */

export function Checkbox({
	checked,
	onChange,
	children,
	disabled,
	indeterminate,
	className,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	children?: ReactNode;
	disabled?: boolean;
	indeterminate?: boolean;
	className?: string;
}) {
	return (
		<label className={["check", disabled ? "check--disabled" : "", className ?? ""].filter(Boolean).join(" ")}>
			<input
				type="checkbox"
				checked={checked}
				disabled={disabled}
				onChange={(event) => onChange(event.target.checked)}
			/>
			<span className="check__box" aria-hidden="true">
				{indeterminate ? (
					<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
						<rect x="1" y="4.5" width="8" height="1.5" fill="currentColor" />
					</svg>
				) : checked ? (
					<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
						<path d="M1.5 5.2 4 7.5 8.5 2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
					</svg>
				) : null}
			</span>
			{children}
		</label>
	);
}

export function Radio({
	checked,
	onChange,
	children,
	disabled,
	name,
}: {
	checked: boolean;
	onChange: () => void;
	children?: ReactNode;
	disabled?: boolean;
	name: string;
}) {
	return (
		<label className={["check", disabled ? "check--disabled" : ""].filter(Boolean).join(" ")}>
			<input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
			<span className="check__box check__box--radio" aria-hidden="true" />
			{children}
		</label>
	);
}

/* ------------------------------------------------------------------ */
/* Segmented control                                                   */
/* ------------------------------------------------------------------ */

export function Segmented<T extends string>({
	value,
	options,
	onChange,
	className,
}: {
	value: T;
	options: Array<{ value: T; label: string }>;
	onChange: (value: T) => void;
	className?: string;
}) {
	return (
		<div className={`segmented ${className ?? ""}`} role="tablist">
			{options.map((option) => (
				<button
					key={option.value}
					type="button"
					role="tab"
					aria-selected={option.value === value}
					className={`segmented__item ${option.value === value ? "segmented__item--active" : ""}`}
					onClick={() => onChange(option.value)}
				>
					{option.label}
				</button>
			))}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

interface ToastItem {
	id: number;
	message: string;
	tone: "default" | "error";
}

interface ToastApi {
	push: (message: string, tone?: "default" | "error") => void;
}

const ToastContext = createContext<ToastApi>({ push: () => undefined });

export function useToast(): ToastApi {
	return useContext(ToastContext);
}

let toastId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
	const [items, setItems] = useState<ToastItem[]>([]);
	const push = useCallback((message: string, tone: "default" | "error" = "default") => {
		const id = ++toastId;
		setItems((current) => [...current, { id, message, tone }]);
		setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), tone === "error" ? 5200 : 3200);
	}, []);
	const api = useMemo(() => ({ push }), [push]);
	return (
		<ToastContext.Provider value={api}>
			{children}
			{items.length > 0
				? createPortal(
						<div className="toast-stack">
							{items.map((item) => (
								<div key={item.id} className={`toast ${item.tone === "error" ? "toast--error" : ""}`}>
									{item.message}
								</div>
							))}
						</div>,
						document.body,
					)
				: null}
		</ToastContext.Provider>
	);
}

/* ------------------------------------------------------------------ */
/* Form field                                                          */
/* ------------------------------------------------------------------ */

export function Field({
	label,
	hint,
	children,
	htmlFor,
}: {
	label: string;
	hint?: string;
	children: ReactNode;
	htmlFor?: string;
}) {
	const generated = useId();
	const id = htmlFor ?? generated;
	return (
		<label className="form-field" htmlFor={id}>
			<span className="form-field__label">{label}</span>
			{children}
			{hint ? <span className="form-field__hint">{hint}</span> : null}
		</label>
	);
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
	return <input className="field" {...props} />;
}
