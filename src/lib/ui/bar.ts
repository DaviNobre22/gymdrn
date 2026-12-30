export const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

let current: HTMLElement | null = null;
let lastHeight = 0;
let leaving: HTMLElement | null = null;

/** Fade an element in over 160 ms. */
export const fadeIn = (el: Element, from = '0'): Animation =>
	el.animate({ opacity: [from, '1'] }, { duration: 160, easing: EASE });

/** Put a removed element back on `body`, fade it out, and drop it. */
export function fadeOut(el: HTMLElement, done?: () => void): void {
	el.inert = true;
	el.dataset.leaving = '';
	document.body.append(el);
	// End keyframe only, so an element still arriving fades from its current opacity.
	el.animate({ opacity: 0 }, { duration: 150, easing: EASE }).onfinish = () => {
		el.remove();
		done?.();
	};
}

/** Bring in a bar where there was none. */
function rise(bar: HTMLElement, reduced: boolean): void {
	fadeIn(bar);
	if (reduced) return;
	bar.animate({ transform: ['translate(0,12px)', 'none'] }, { duration: 220, easing: EASE });
}

/** Grow or shrink a bar from the height of the one it replaces. */
function glide(bar: HTMLElement, from: number, to: number): void {
	const padding = Number.parseFloat(getComputedStyle(bar).paddingTop);
	const fromPadding = Math.max(0, padding + (from - to) / 2);
	bar.animate(
		[{ minHeight: `${from}px`, paddingBlock: `${fromPadding}px` }, { minHeight: `${to}px` }],
		{ duration: 160, easing: EASE },
	);
}

/** Smooth a bar's arrival, swap, and exit. */
export function takePlace(bar: HTMLElement): () => void {
	const { height } = bar.getBoundingClientRect();
	const from = leaving?.isConnected ? getComputedStyle(leaving).opacity : '';
	const previous = current || from ? lastHeight : 0;
	leaving?.remove();
	leaving = null;
	current = bar;
	const reduced = reducedMotion();
	const gliding = previous && previous !== height && !reduced;

	if (previous) {
		for (const child of bar.children) fadeIn(child);
		if (from) fadeIn(bar, from);
		if (gliding) glide(bar, previous, height);
	} else if (lastHeight) {
		rise(bar, reduced);
	}
	lastHeight = gliding ? previous : height;

	const observer = new ResizeObserver(() => {
		if (current === bar) lastHeight = bar.getBoundingClientRect().height;
	});
	observer.observe(bar, { box: 'border-box' });

	return () => {
		observer.disconnect();
		if (current !== bar) return;
		// Keep `current` until the microtask so a replacement bar in the same update swaps directly.
		queueMicrotask(() => {
			if (current !== bar) return;
			current = null;
			fadeOut(bar);
			leaving = bar;
		});
	};
}
