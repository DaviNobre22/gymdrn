<script lang="ts">
import type { Snippet } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { EASE, fadeOut } from './bar.ts';

// Most things come from the phone faster than this, and a flash of grey would feel slower.
const DELAY_MS = 150;

let {
	class: className = '',
	children,
}: {
	class?: string;
	/** Grey shapes, `bg-fill`, the size and place of what is coming. */
	children: Snippet;
} = $props();

let late = $state(false);
let el = $state<HTMLDivElement | undefined>(undefined);

$effect(() => {
	const timer = setTimeout(() => {
		late = true;
	}, DELAY_MS);
	return () => clearTimeout(timer);
});

const isOverlay = (node: Element) =>
	node.tagName === 'DIALOG' || getComputedStyle(node).position === 'fixed';

$effect(() => {
	const shapes = el;
	if (!shapes) return;
	const main = shapes.closest('main');
	const parent = shapes.parentElement;
	if (!main || !parent) return;

	// Queue after enter.ts's MutationObserver so this fade isn't overridden by the screen entrance.
	queueMicrotask(() => {
		if (shapes.isConnected) shapes.animate({ opacity: [0, 1] }, { duration: 160, easing: EASE });
	});

	const observer = new MutationObserver((records) => {
		if (shapes.isConnected) return;
		observer.disconnect();
		if (!main.isConnected) return;

		const added = new Set<Element>();
		let spot: Element | undefined;
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node instanceof Element) added.add(node);
			}
			if (!spot && record.target === parent) {
				for (const node of record.addedNodes) {
					if (node instanceof Element && !isOverlay(node)) {
						spot = node;
						break;
					}
				}
			}
		}

		for (const node of added) {
			let inside = false;
			for (let up = node.parentElement; up; up = up.parentElement) {
				if (added.has(up)) {
					inside = true;
					break;
				}
			}
			if (inside || isOverlay(node) || node.getAnimations().length) continue;
			node.animate({ opacity: [0, 1] }, { duration: 160, easing: EASE });
		}

		if (spot) {
			const { left, top, width } = spot.getBoundingClientRect();
			shapes.removeAttribute('data-skeleton');
			Object.assign(shapes.style, {
				position: 'fixed',
				left: `${left}px`,
				top: `${top}px`,
				width: `${width}px`,
				zIndex: '0',
			});
			fadeOut(shapes);
		}
	});
	observer.observe(main, { childList: true, subtree: true });
	// Not disconnected in cleanup so the observer still receives the removal records.
});
</script>

{#if late}
	<div bind:this={el} data-skeleton class={className}>
		<span class="sr-only">{i18n.messages.shell.loading}</span>
		<div aria-hidden="true" class="shapes">{@render children()}</div>
	</div>
{/if}

<style>
@media (prefers-reduced-motion: no-preference) {
	.shapes {
		animation: breathe 1.4s ease-in-out infinite alternate;
	}
}

@keyframes breathe {
	to {
		opacity: 0.5;
	}
}
</style>
