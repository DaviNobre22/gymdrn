const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

let lastHeight: number | null = null;

/** Fade a swapped-in bar's contents in and glide from the previous bar's height. */
export function takePlace(bar: HTMLElement): void {
	const height = bar.getBoundingClientRect().height;
	const previous = lastHeight;
	lastHeight = height;
	if (previous === null) return;

	for (const child of bar.children) {
		child.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: 160,
			easing: EASE,
			fill: 'backwards',
		});
	}
	if (previous === height || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	const padding = Number.parseFloat(getComputedStyle(bar).paddingTop);
	const fromPadding = Math.max(0, padding + (previous - height) / 2);
	bar.animate(
		[
			{ minHeight: `${previous}px`, paddingBlock: `${fromPadding}px` },
			{ minHeight: `${height}px`, paddingBlock: `${padding}px` },
		],
		{ duration: 160, easing: EASE, fill: 'backwards' },
	);
}
