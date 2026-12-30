<script lang="ts">
import type { Snippet } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { fadeIn, fadeOut } from './bar.ts';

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

$effect(() => {
	const timer = setTimeout(() => {
		late = true;
	}, DELAY_MS);
	return () => clearTimeout(timer);
});

const isOverlay = (node: Element) => getComputedStyle(node).position === 'fixed';

function watchSwap(shapes: HTMLDivElement) {
	const main = shapes.closest('main');
	const parent = shapes.parentElement;
	if (!main || !parent) return;

	// Queue after enter.ts's MutationObserver so this fade isn't overridden by the screen entrance.
	queueMicrotask(() => {
		if (shapes.isConnected) fadeIn(shapes);
	});

	const observer = new MutationObserver((records) => {
		if (shapes.isConnected) return;
		observer.disconnect();
		if (!main.isConnected) return;

		const added: Element[] = [];
		let spot: Element | undefined;
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (!(node instanceof Element)) continue;
				if (!added.includes(node)) added.push(node);
				if (!spot && record.target === parent && !isOverlay(node)) spot = node;
			}
		}

		for (const node of added) {
			const inside = added.some((other) => other !== node && other.contains(node));
			if (inside || isOverlay(node) || node.getAnimations().length) continue;
			fadeIn(node);
		}

		if (spot) {
			const { left, top, width } = spot.getBoundingClientRect();
			delete shapes.dataset.skeleton;
			shapes.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;z-index:0`;
			fadeOut(shapes);
		}
	});
	// Not disconnected in cleanup so the observer still receives the removal records.
	observer.observe(main, { childList: true, subtree: true });
}
</script>

{#if late}
	<div {@attach watchSwap} data-skeleton class={className}>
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
