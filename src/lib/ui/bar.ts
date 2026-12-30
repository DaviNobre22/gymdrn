export const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

let current: HTMLElement | null = null;
let lastHeight = 0;
let leaving: HTMLElement | null = null;

/** Fade an element in over 160 ms. */
export const fadeIn = (el: Element, from = '0'): Animation =>
	el.animate({ opacity: [from, '1'] }, { duration: 160, easing: EASE });

/** Put a removed element back on `body`, fade it out, and drop it. */
export function fadeOut(el: HTMLElement): void {
	el.inert = true;
	el.dataset.leaving = '';
	document.body.append(el);
	// End keyframe only, so an element still arriving fades from its current opacity.
	el.animate({ opacity: 0 }, { duration: 150, easing: EASE }).onfinish = () => el.remove();
}

/** Smooth a bar's arrival, swap, and exit. */
export function takePlace(bar: HTMLElement): () => void {
	const height = bar.getBoundingClientRect().height;
	const old = leaving?.isConnected ? leaving : null;
	const previous = current || old ? lastHeight : null;
	const from = old && getComputedStyle(old).opacity;
	leaving?.remove();
	leaving = null;
	current = bar;
	const reduced = reducedMotion();
	const gliding = previous !== null && previous !== height && !reduced;

	if (lastHeight) {
		if (previous === null) {
			fadeIn(bar);
			if (!reduced) {
				bar.animate(
					{ transform: ['translateY(12px)', 'translateY(0)'] },
					{ duration: 220, easing: EASE },
				);
			}
		} else {
			for (const child of bar.children) fadeIn(child);
			if (from) fadeIn(bar, from);
			if (gliding) {
				const padding = Number.parseFloat(getComputedStyle(bar).paddingTop);
				const fromPadding = Math.max(0, padding + (previous - height) / 2);
				bar.animate(
					[
						{ minHeight: `${previous}px`, paddingBlock: `${fromPadding}px` },
						{ minHeight: `${height}px` },
					],
					{ duration: 160, easing: EASE },
				);
			}
		}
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
