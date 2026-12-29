/** How long a leaving message can still be tapped; slightly past its 150 ms fade. */
export const LEAVE_MS = 200;

/** Leave an inert fading copy of the visible toast on `body` when its screen unmounts. */
export function leaveBehind(): void {
	const original = [...document.querySelectorAll<HTMLElement>('.toast')].find(
		(el) => getComputedStyle(el).visibility === 'visible',
	);
	const glass = original?.querySelector<HTMLElement>('.glass');
	if (!original || !glass) return;
	const clone = original.cloneNode(true) as HTMLElement;
	const cloneGlass = clone.querySelector<HTMLElement>('.glass');
	if (!cloneGlass) return;
	const { opacity, transform } = getComputedStyle(glass);
	clone.classList.remove('toast');
	clone.classList.add('open');
	clone.setAttribute('aria-hidden', 'true');
	clone.inert = true;
	clone.style.translate = getComputedStyle(original).translate;
	cloneGlass.style.transition = 'none';
	cloneGlass.style.opacity = opacity;
	cloneGlass.style.transform = transform;
	document.body.append(clone);
	// Flush current styles before clearing inline values so the copy leaves from where it is.
	getComputedStyle(cloneGlass).opacity;
	cloneGlass.style.transition = '';
	cloneGlass.style.opacity = '';
	cloneGlass.style.transform = '';
	clone.classList.remove('open');
	setTimeout(() => clone.remove(), LEAVE_MS);
}
