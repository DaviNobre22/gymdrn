/** How long a news message stays before it leaves. */
export const STAY_MS = 8000;
/** How long a leaving message can still be tapped; slightly past its 150 ms fade. */
export const LEAVE_MS = 200;

/** Hides a message after STAY_MS, then tells the caller it is gone LEAVE_MS later. */
export function messageTimer(onHide: () => void, onGone?: () => void) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stop = () => clearTimeout(timer);
	return {
		stop,
		start() {
			stop();
			timer = setTimeout(() => {
				onHide();
				timer = onGone ? setTimeout(onGone, LEAVE_MS) : undefined;
			}, STAY_MS);
		},
	};
}

/** Keeps focus and page end clear of a visible message of any height. */
export function observeSpace(el: HTMLElement, main: Element | null, name: string): () => void {
	const root = document.documentElement;
	const room = `--${name}-room`;
	const update = () => {
		const height = el.offsetHeight + 8;
		root.style.setProperty(`--${name}-space`, `${height}px`);
		if (
			main instanceof HTMLElement &&
			height > (parseFloat(main.style.getPropertyValue(room)) || 0)
		) {
			main.style.setProperty(room, `${height}px`);
		}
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
		const cloneBox = clone.firstElementChild as HTMLElement;
		clone.classList.replace('toast', 'open');
		clone.setAttribute('aria-hidden', 'true');
		clone.inert = true;
		cloneBox.querySelector('[role=alert]')?.removeAttribute('role');
		cloneBox.querySelector('.msg-swap')?.classList.remove('msg-swap');
		clone.style.translate = getComputedStyle(original).translate;
		cloneBox.style.transition = 'none';
		cloneBox.style.opacity = opacity;
		cloneBox.style.transform = transform;
		document.body.append(clone);
		// Flush current styles before clearing inline values so the copy leaves from where it is.
		getComputedStyle(cloneBox).opacity;
		cloneBox.removeAttribute('style');
		clone.classList.remove('open');
		setTimeout(() => clone.remove(), LEAVE_MS);
	}
}

/** Moves focus off a closing or replaced message button unless something else took it. */
export function rescueFocus(box: HTMLElement): void {
	// After the page has changed, and after a screen that moves the focus itself.
	setTimeout(() => {
		const active = document.activeElement ?? document.body;
		const lost = box.contains(active) ? !active.closest('.open') : active === document.body;
		if (!lost || !box.isConnected) return;
		const next =
			document.querySelector<HTMLElement>('.problem.open :is(button,a)') ??
			document.querySelector<HTMLElement>('main:not([hidden]) h1');
		next?.focus({ preventScroll: true });
	});
}
