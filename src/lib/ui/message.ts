/** How long a leaving message can still be tapped; slightly past its 150 ms fade. */
export const LEAVE_MS = 200;

/** Leave an inert fading copy of the open toast on `body` when its screen unmounts. */
export function leaveBehind(): void {
	const original = document.querySelector<HTMLElement>('.toast.open');
	if (!original) return;
	const clone = original.cloneNode(true) as HTMLElement;
	const cloneGlass = clone.querySelector<HTMLElement>('.glass');
	if (!cloneGlass) return;
	clone.classList.remove('toast');
	clone.setAttribute('aria-hidden', 'true');
	clone.inert = true;
	clone.style.translate = getComputedStyle(original).translate;
	cloneGlass.style.transition = 'none';
	document.body.append(clone);
	// Flush open styles before clearing transition so the entrance does not replay.
	getComputedStyle(cloneGlass).opacity;
	cloneGlass.style.transition = '';
	clone.classList.remove('open');
	setTimeout(() => clone.remove(), LEAVE_MS);
}
