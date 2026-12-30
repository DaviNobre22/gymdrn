export const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

let seen = false;
let current: HTMLElement | null = null;
let lastHeight = 0;
let leaving: HTMLElement | null = null;
let leavingAnim: Animation | null = null;

/** Put a removed element back on `body`, fade it out, and drop it. */
export function fadeOut(el: HTMLElement): Animation {
	el.inert = true;
	el.setAttribute('aria-hidden', 'true');
	el.setAttribute('data-leaving', '');
	el.style.pointerEvents = 'none';
	document.body.append(el);
	const anim = el.animate({ opacity: [1, 0] }, { duration: 150, easing: EASE });
	anim.onfinish = () => el.remove();
	return anim;
}

/** Smooth a bar's arrival, swap, and exit. */
export function takePlace(bar: HTMLElement): () => void {
	const height = bar.getBoundingClientRect().height;
	const wasLeaving = !!leaving;
	if (leaving) {
		leavingAnim?.cancel();
		leaving.remove();
		leaving = null;
		leavingAnim = null;
	}
	const hadCurrent = !!current;
	if (current?.isConnected) lastHeight = current.getBoundingClientRect().height;
	const previous = hadCurrent || wasLeaving ? lastHeight : null;
	current = bar;
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const gliding = seen && previous !== null && previous !== height && !reduced;
	lastHeight = gliding ? previous : height;

	if (!seen) {
		seen = true;
	} else if (previous === null) {
		bar.animate({ opacity: [0, 1] }, { duration: 160, easing: EASE });
		if (!reduced) {
			bar.animate(
				{ transform: ['translateY(12px)', 'translateY(0)'] },
				{ duration: 220, easing: EASE },
			);
		}
	} else {
		for (const child of bar.children) {
			child.animate({ opacity: [0, 1] }, { duration: 160, easing: EASE });
		}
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

	const observer = new ResizeObserver(() => {
		if (current === bar) lastHeight = bar.getBoundingClientRect().height;
	});
	observer.observe(bar);

	return () => {
		observer.disconnect();
		if (current !== bar) return;
		// Keep `current` until the microtask so a replacement bar in the same update swaps directly.
		queueMicrotask(() => {
			if (current !== bar) return;
			current = null;
			const anim = fadeOut(bar);
			leaving = bar;
			leavingAnim = anim;
			anim.onfinish = () => {
				bar.remove();
				if (leaving === bar) {
					leaving = null;
					leavingAnim = null;
				}
			};
		});
	};
}
