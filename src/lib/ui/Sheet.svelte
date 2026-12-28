<script lang="ts">
import { onDestroy, type Snippet } from 'svelte';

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
let openerEl: HTMLElement | null = null;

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
	if (!dialogEl) return;
	dialogEl.inert = false;
	dialogEl.showModal();
	holdPage();
	focusTitle();
}

/** The title, so no keyboard opens and a screen reader says what this is. */
export function focusTitle(): void {
	// Dragging down closes it, unless there is more to scroll to.
	if (dialogEl) dialogEl.style.touchAction = isLong() ? 'pan-y' : '';
	titleEl?.focus({ preventScroll: true });
}

/** Closes after an action. The action decides where the focus goes. */
export function close(): void {
	if (!dialogEl?.open) return;
	settle();
	dialogEl.close();
	// Still on screen while it slides out, but not for the keyboard.
	dialogEl.inert = true;
	releasePage();
}

/** Closes without doing anything: the focus goes back to where it was. */
export function dismiss(): void {
	if (locked) return;
	close();
	openerEl?.focus({ preventScroll: true });
}

onDestroy(() => {
	if (dialogEl?.open) releasePage();
});

let drag: { id: number; startY: number; lastY: number; lastTime: number; speed: number } | null =
	null;
let dragging = false;
let dragged = false;

function settle(): void {
	drag = null;
	dragging = false;
	if (!dialogEl) return;
	dialogEl.style.transform = '';
	dialogEl.style.transition = '';
}

function handleDown(event: PointerEvent): void {
	dragged = false;
	if (locked || !event.isPrimary || event.button !== 0) return;
	// Text is selected, and long content scrolled, by the same movement.
	if (event.target instanceof HTMLInputElement) return;
	if (isLong()) return;
	const { clientY, pointerId, timeStamp } = event;
	drag = { id: pointerId, startY: clientY, lastY: clientY, lastTime: timeStamp, speed: 0 };
}

function handleMove(event: PointerEvent): void {
	if (!drag || !dialogEl || event.pointerId !== drag.id) return;
	if (!dragging) {
		if (Math.abs(event.clientY - drag.startY) < DRAG_START_PX) return;
		dragging = true;
		dragged = true;
		drag.startY = event.clientY;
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
	settle();
	if (isClosing) dismiss();
}

function handleClick(event: MouseEvent): void {
	if (dragged) {
		// The end of a drag, not a tap on the button under the finger.
		dragged = false;
		event.preventDefault();
		event.stopPropagation();
		return;
	}
	if (event.target !== dialogEl || !dialogEl) return;
	const { top, left, right } = dialogEl.getBoundingClientRect();
	// Enter in a field clicks at 0, 0, but on a button, never on the sheet itself.
	if (event.clientY < top || event.clientX < left || event.clientX > right) dismiss();
}
</script>

<dialog
	bind:this={dialogEl}
	aria-labelledby={titleId}
	oncancel={(event) => {
		event.preventDefault();
		dismiss();
	}}
	onclose={() => {
		// The browser can close it by itself, as with Android's back gesture.
		if (!document.querySelector('dialog[open]')) releasePage();
	}}
	onpointerdown={handleDown}
	onpointermove={handleMove}
	onpointerup={handleUp}
	onpointercancel={handleUp}
	onclickcapture={handleClick}
	class="sheet"
>
	<div aria-hidden="true" class="mx-auto mb-3 h-1 w-9 rounded-full bg-ink opacity-50"></div>
	<h2
		bind:this={titleEl}
		id={titleId}
		tabindex="-1"
		class="mb-4 text-xl font-bold tracking-tight wrap-anywhere focus:outline-none"
	>
		{title}
	</h2>
	{@render children()}
</dialog>

<style>
.sheet {
	/* The solid fill is almost the colour of the sheet, so controls in it use a clear one. */
	--color-fill: var(--color-sheet-fill);
	--color-fill-press: var(--color-sheet-press);
	--color-line: var(--color-glass-edge);
	position: fixed;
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
		display 200ms allow-discrete,
		overlay 200ms allow-discrete;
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
		display 200ms allow-discrete,
		overlay 200ms allow-discrete;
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
			display 220ms allow-discrete,
			overlay 220ms allow-discrete;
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
