/**
 * The Build mark: a geometric monoline B with a blue full stop.
 * Paper-and-ink brand figure: three strokes, one accent dot, legible at 11px.
 */
export function BuildMark({ size = 16, className }: { size?: number; className?: string }) {
	return (
		<svg width={size} height={size} viewBox="0 0 32 32" className={className} role="img" aria-label="Build">
			<g fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
				<path d="M8 6v20" />
				<path d="M8 6h6.5a5 5 0 0 1 0 10H8" />
				<path d="M8 16h7.5a5 5 0 0 1 0 10H8" />
			</g>
			<circle cx="24.6" cy="23.8" r="2.1" fill="#2F6FED" />
		</svg>
	);
}
