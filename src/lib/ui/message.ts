/** How long a leaving message can still be tapped; slightly past its 150 ms fade. */
export const LEAVE_MS = 200;

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** Leave an inert fading copy of the open toast on `body` when its screen unmounts. */
export function leaveBehind(): void {
	const original = document.querySelector<HTMLElement>('.toast.open');
	const glass = original?.querySelector<HTMLElement>('.glass');
	if (!original || !glass) return;
	const { opacity, transform } = getComputedStyle(glass);
	if (Number(opacity) === 0) return;
	const clone = original.cloneNode(true) as HTMLElement;
	clone.classList.remove('toast');
	clone.setAttribute('aria-hidden', 'true');
	clone.inert = true;
	clone.style.translate = getComputedStyle(original).translate;
	clone.style.transition = 'none';
	const cloneGlass = clone.querySelector<HTMLElement>('.glass');
	if (!cloneGlass) return;
	cloneGlass.style.transition = 'none';
	cloneGlass.style.opacity = opacity;
	cloneGlass.style.transform = transform;
	document.body.append(clone);
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const keyframes: Keyframe[] = reduced
		? [{ opacity }, { opacity: '0' }]
		: [
				{ opacity, transform },
				{ opacity: '0', transform: 'translateY(8px)' },
			];
	const done = () => clone.remove();
	const anim = cloneGlass.animate(keyframes, { duration: 150, easing: EASE, fill: 'forwards' });
	anim.addEventListener('finish', done, { once: true });
	anim.addEventListener('cancel', done, { once: true });
}
