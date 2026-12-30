<script lang="ts">
import { onDestroy, type Snippet, tick } from 'svelte';
import { EASE } from './bar.ts';

let {
	title,
	locked = false,
	children,
}: {
	/** Names the thing the sheet changes. */
	title: string;
	/** While something is being saved the sheet can't be closed. */
	locked?: boolean;
	children: Snippet;
} = $props();

const titleId = $props.id();
const DRAG_START_PX = 10;

let dialogEl = $state<HTMLDialogElement | undefined>(undefined);
let titleEl = $state<HTMLHeadingElement | undefined>(undefined);
let headerEl = $state<HTMLElement | undefined>(undefined);
let openerEl: HTMLElement | null = null;
let closedHere = false;
// Nothing is built for a sheet nobody has opened.
let wasOpened = $state(false);

const holdPage = () => {
	document.documentElement.style.overflow = 'hidden';
};
const releasePage = () => {
	document.documentElement.style.overflow = '';
};

const isLong = () => !!dialogEl && dialogEl.scrollHeight > dialogEl.clientHeight;

/** `opener` gets the focus back when the sheet is dismissed. */
export function open(opener?: HTMLElement | null): void {
	openerEl = opener ?? null;
	settle();
	dragged = false;
	closedHere = false;
	if (!dialogEl) return;
	wasOpened = true;
	dialogEl.inert = false;
	dialogEl.showModal();
	holdPage();
	focusTitle();
}

/** The title, so no keyboard opens and a screen reader says what this is. */
export function focusTitle(): void {
	titleEl?.focus({ preventScroll: true });
}

/** Swap what the sheet asks, keeping the new controls in place from the first frame. */
export async function change(update: () => void): Promise<void> {
	const oldHeight = dialogEl?.getBoundingClientRect().height ?? 0;
	update();
	await tick();
	focusTitle();
	if (!dialogEl?.open) return;
	const options = { duration: 160, easing: EASE };
	titleEl?.animate({ opacity: [0, 1] }, options);
	for (const child of dialogEl.children) {
		if (child !== headerEl) child.animate({ opacity: [0, 1] }, options);
	}
	const diff = oldHeight - dialogEl.getBoundingClientRect().height;
	if (diff > 0 && headerEl && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
		const pad = Number.parseFloat(getComputedStyle(headerEl).paddingBottom);
		headerEl.animate([{ paddingBottom: `${pad + diff}px` }, { paddingBottom: `${pad}px` }], {
			duration: 220,
			easing: EASE,
		});
	}
}

/** Closes after an action. The action decides where the focus goes. */
export function close(): void {
	if (!dialogEl?.open) return;
	// Sliding out starts from the edge again. Only fading, it stays where the finger left it.
	const { transform } = dialogEl.style;
	settle();
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) dialogEl.style.transform = transform;
	closedHere = true;
	dialogEl.close();
	leave();
}

/** Closes without doing anything: the focus goes back to where it was. */
export function dismiss(): void {
	if (locked) return;
	close();
	openerEl?.focus({ preventScroll: true });
}

/** Still on screen while it slides out, but not for the keyboard. */
function leave(): void {
	if (dialogEl) dialogEl.inert = true;
	releasePage();
}

function handleClose(): void {
	if (closedHere || !dialogEl) return;
	// The browser closed it by itself: Escape or Android's back, twice, can't be refused.
	if (locked) {
		dialogEl.showModal();
		focusTitle();
	} else {
		leave();
	}
}

// Dragging down closes it, unless there is more to scroll to. Turning the phone changes that.
$effect(() => {
	if (!dialogEl) return;
	const element = dialogEl;
	const observer = new ResizeObserver(() => {
		element.style.touchAction = isLong() ? 'pan-y' : '';
	});
	observer.observe(element);
	return () => observer.disconnect();
});

onDestroy(() => {
	if (dialogEl?.open) releasePage();
});

let drag: { id: number; startY: number; lastY: number; lastTime: number; speed: number } | null =
	null;
let dragging = false;
let dragged = false;
let pressedOutside = false;

function settle(): void {
	drag = null;
	dragging = false;
	if (!dialogEl) return;
	dialogEl.style.transform = '';
	dialogEl.style.transition = '';
}

function isOutside(event: MouseEvent): boolean {
	if (event.target !== dialogEl || !dialogEl) return false;
	const { top, left, right } = dialogEl.getBoundingClientRect();
	return event.clientY < top || event.clientX < left || event.clientX > right;
}

function handleDown(event: PointerEvent): void {
	dragged = false;
	pressedOutside = isOutside(event);
	if (pressedOutside) return;
	if (locked || !event.isPrimary || event.button !== 0) return;
	// Text is selected, and long content scrolled, by the same movement.
	if (event.target instanceof HTMLInputElement) return;
	if (isLong() && !headerEl?.contains(event.target as Node)) return;
	const { clientY, pointerId, timeStamp } = event;
	drag = { id: pointerId, startY: clientY, lastY: clientY, lastTime: timeStamp, speed: 0 };
}

function handleMove(event: PointerEvent): void {
	if (!drag || !dialogEl || event.pointerId !== drag.id) return;
	if (!dragging) {
		if (Math.abs(event.clientY - drag.startY) < DRAG_START_PX) return;
		dragging = true;
		dragged = true;
		// From where it is now: it may still be sliding in.
		drag.startY = event.clientY - new DOMMatrixReadOnly(getComputedStyle(dialogEl).transform).m42;
		dialogEl.setPointerCapture(drag.id);
		dialogEl.style.transition = 'none';
	}
	const elapsed = event.timeStamp - drag.lastTime;
	if (elapsed > 0) drag.speed = (event.clientY - drag.lastY) / elapsed;
	drag.lastY = event.clientY;
	drag.lastTime = event.timeStamp;
	const moved = event.clientY - drag.startY;
	dialogEl.style.transform = `translateY(${Math.max(0, moved)}px)`;
}

function handleUp(event: PointerEvent): void {
	if (!drag || !dialogEl || event.pointerId !== drag.id) return;
	const moved = event.clientY - drag.startY;
	// A finger that stopped before letting go is not throwing the sheet.
	const speed = event.timeStamp - drag.lastTime > 80 ? 0 : drag.speed;
	const isClosing =
		dragging && event.type === 'pointerup' && moved + speed * 300 > dialogEl.offsetHeight / 2;
	if (isClosing && !locked) dismiss();
	else settle();
}

function handleClick(event: MouseEvent): void {
	// The end of a drag, not a tap on the button under the finger. A key press has no detail.
	if (dragged && event.detail > 0) {
		dragged = false;
		event.preventDefault();
		event.stopPropagation();
		return;
	}
	if (pressedOutside && isOutside(event)) dismiss();
}
</script>

<dialog
	bind:this={dialogEl}
	aria-labelledby={titleId}
	oncancel={(event) => {
		event.preventDefault();
		dismiss();
	}}
	onclose={handleClose}
	onpointerdown={handleDown}
	onpointermove={handleMove}
	onpointerup={handleUp}
	onpointercancel={handleUp}
	onclickcapture={handleClick}
	class="sheet"
>
	<header bind:this={headerEl} class="grip pb-4">
		<div aria-hidden="true" class="mx-auto mb-3 h-1 w-9 rounded-full bg-ink opacity-50"></div>
		<h2
			bind:this={titleEl}
			id={titleId}
			tabindex="-1"
			class="text-xl font-bold tracking-tight wrap-anywhere focus:outline-none"
		>
			{title}
		</h2>
	</header>
	{#if wasOpened}
		{@render children()}
	{/if}
</dialog>

<style>
.sheet {
	/* The solid fill is almost the colour of the sheet, so controls in it use a clear one. */
	--color-fill: var(--color-sheet-fill);
	--color-fill-press: var(--color-sheet-press);
	--color-line: var(--color-glass-edge);
	position: fixed;
	/* Where the browser drops a closed dialog behind the page, it still slides out over the bars. */
	z-index: 20;
	inset: auto 0 0;
	width: 100%;
	max-width: 28rem;
	max-height: calc(100dvh - env(safe-area-inset-top) - 1rem);
	margin: 0 auto;
	overflow-y: auto;
	overscroll-behavior: contain;
	border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
	background-color: var(--color-glass-thick);
	padding: 0.5rem 1rem calc(1rem + env(safe-area-inset-bottom));
	box-shadow:
		0 0 0 1px var(--color-glass-edge),
		0 -8px 40px var(--color-sheet-shadow);
	color: var(--color-ink);
	touch-action: pan-x pinch-zoom;
	backdrop-filter: blur(20px) saturate(180%);
	opacity: 0;
	transition:
		opacity 200ms ease-out,
		display 200ms,
		overlay 200ms;
	transition-behavior: allow-discrete;
}

.grip {
	touch-action: pan-x pinch-zoom;
}

.sheet:not([open]) {
	pointer-events: none;
}

.sheet[open] {
	opacity: 1;
}

.sheet::backdrop {
	background-color: var(--color-scrim);
	opacity: 0;
	transition:
		opacity 200ms ease-out,
		display 200ms,
		overlay 200ms;
	transition-behavior: allow-discrete;
}

.sheet[open]::backdrop {
	opacity: 1;
}

@starting-style {
	.sheet[open],
	.sheet[open]::backdrop {
		opacity: 0;
	}
}

/* Comes from the bottom and leaves the same way. Without motion it only fades. */
@media (prefers-reduced-motion: no-preference) {
	.sheet {
		transform: translateY(100%);
		opacity: 1;
		transition:
			transform 220ms cubic-bezier(0.32, 0.72, 0, 1),
			display 220ms,
			overlay 220ms;
		transition-behavior: allow-discrete;
	}

	.sheet[open] {
		transform: none;
		transition-duration: 320ms;
	}

	@starting-style {
		.sheet[open] {
			transform: translateY(100%);
			opacity: 1;
		}
	}
}

@media (prefers-reduced-transparency: reduce) {
	.sheet {
		background-color: var(--color-glass-solid);
		backdrop-filter: none;
	}
}

@media (prefers-contrast: more) {
	.sheet {
		background-color: var(--color-glass-solid);
		box-shadow: 0 0 0 1px var(--color-line-control);
		backdrop-filter: none;
	}
}
</style>
