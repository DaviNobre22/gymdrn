<script lang="ts" module>
let shown: Element | null = null;
let shownAt = '';
</script>

<script lang="ts">
import type { Snippet } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { fadeIn, fadeOut, reducedMotion } from './bar.ts';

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

const path = location.pathname;
const handedOver = !!shown?.isConnected && shownAt === path;
let late = $state(handedOver);

$effect(() => {
	if (late) return;
	const timer = setTimeout(() => {
		late = true;
	}, DELAY_MS);
	return () => clearTimeout(timer);
});

const isOverlay = (node: Element) => getComputedStyle(node).position === 'fixed';

function watchSwap(shapes: HTMLDivElement) {
	const parent = shapes.parentElement;
	const host = shapes.closest('main')?.parentElement;
	if (!parent || !host) return;
	shown = shapes;
	shownAt = path;

	if (!reducedMotion()) {
		shapes.lastElementChild?.animate(
			{ opacity: 0.5 },
			{ duration: 1400, easing: 'ease-in-out', direction: 'alternate', iterations: Infinity },
		);
	}

	// Queue after enter.ts's MutationObserver so this fade isn't overridden by the screen entrance.
	if (!handedOver) {
		queueMicrotask(() => {
			if (shapes.isConnected) fadeIn(shapes);
		});
	}

	const observer = new MutationObserver((records) => {
		if (shapes.isConnected) return;
		observer.disconnect();
		if (shown === shapes) shown = null;
		if (location.pathname !== path) return;

		const added: Element[] = [];
		let spot: Element | undefined;
		let nextMain: Element | undefined;
		for (const { addedNodes, target } of records) {
			for (const node of addedNodes) {
				if (!(node instanceof Element)) continue;
				if (!added.includes(node)) added.push(node);
				if (node.localName === 'main') nextMain = node;
				else if (!spot && target === parent && !isOverlay(node)) spot = node;
			}
		}

		if (nextMain) spot = undefined;
		for (const node of nextMain ? nextMain.children : added) {
			if (
				nextMain
					? node.localName === 'header'
					: added.some((other) => other !== node && other.contains(node))
			)
				continue;
			if (isOverlay(node)) continue;
			if (nextMain && !spot) spot = node;
			if (!node.getAnimations().length) fadeIn(node);
		}

		if (spot) {
			const { left, top, width } = spot.getBoundingClientRect();
			delete shapes.dataset.skeleton;
			shapes.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;z-index:0`;
			fadeOut(shapes);
		}
	});
	// Not disconnected in cleanup so the observer still receives the removal records.
	observer.observe(host, { childList: true, subtree: true });
}
</script>

{#if late}
	<div {@attach watchSwap} data-skeleton class={className}>
		<span class="sr-only">{i18n.messages.shell.loading}</span>
		<div aria-hidden="true">{@render children()}</div>
	</div>
{/if}
