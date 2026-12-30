/** How long a news message stays before it leaves. */
export const STAY_MS = 8000;
/** How long a leaving message can still be tapped; slightly past its 150 ms fade. */
export const LEAVE_MS = 200;

/** Hides a message after STAY_MS, then tells the caller it is gone LEAVE_MS later. */
export function messageTimer(onHide: () => void, onGone?: () => void) {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const stop = () => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	};
	const start = () => {
		stop();
		timer = setTimeout(() => {
			onHide();
			if (!onGone) {
				timer = null;
				return;
			}
			timer = setTimeout(() => {
				timer = null;
				onGone();
			}, LEAVE_MS);
		}, STAY_MS);
	};
	return {
		start,
		stop,
		get running() {
			return timer !== null;
		},
	};
}

/** Keeps focus and page end clear of a visible message of any height. */
export function observeSpace(el: HTMLElement, main: Element | null, name: string): () => void {
	const root = document.documentElement;
	const update = () => {
		const space = `${el.offsetHeight + 8}px`;
		root.style.setProperty(`--${name}-space`, space);
		if (main instanceof HTMLElement) main.style.setProperty(`--${name}-room`, space);
	};
	update();
	const observer = new ResizeObserver(update);
	observer.observe(el);
	return () => {
		observer.disconnect();
		root.style.removeProperty(`--${name}-space`);
	};
}

/** Leave an inert fading copy of every visible screen message on `body` when its screen unmounts. */
export function leaveBehind(): void {
	for (const original of document.querySelectorAll<HTMLElement>('.toast')) {
		if (getComputedStyle(original).visibility !== 'visible') continue;
		const box = original.firstElementChild as HTMLElement | null;
		if (!box) continue;
		const { opacity, transform } = getComputedStyle(box);
		const clone = original.cloneNode(true) as HTMLElement;
		const cloneBox = clone.firstElementChild as HTMLElement | null;
		if (!cloneBox) continue;
		clone.classList.remove('toast');
		clone.classList.add('open');
		clone.setAttribute('aria-hidden', 'true');
		clone.inert = true;
		cloneBox.querySelector('[role="alert"]')?.removeAttribute('role');
		clone.style.translate = getComputedStyle(original).translate;
		cloneBox.style.transition = 'none';
		cloneBox.style.opacity = opacity;
		cloneBox.style.transform = transform;
		document.body.append(clone);
		// Flush current styles before clearing inline values so the copy leaves from where it is.
		getComputedStyle(cloneBox).opacity;
		cloneBox.style.transition = '';
		cloneBox.style.opacity = '';
		cloneBox.style.transform = '';
		clone.classList.remove('open');
		setTimeout(() => clone.remove(), LEAVE_MS);
	}
}
