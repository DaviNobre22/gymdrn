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

function watchSwap(shapes: HTMLDivElement) {
	const parent = shapes.parentElement;
	const host = shapes.closest('main')?.parentElement;
	if (!host) return;
	shown = shapes;
	shownAt = path;

	const breath = reducedMotion()
		? null
		: shapes.lastElementChild?.animate(
				{ opacity: 0.5 },
				{ duration: 1400, easing: 'ease-in-out', direction: 'alternate', iterations: Infinity },
			);

	// Queue after enter.ts's MutationObserver so this fade isn't overridden by the screen entrance.
	if (!handedOver) {
		queueMicrotask(() => {
			if (shapes.isConnected) fadeIn(shapes);
		});
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
	const observer = new MutationObserver((records) => {
		if (shapes.isConnected) return;
		observer.disconnect();
		if (shown === shapes) shown = null;
		let spot: Element | undefined;
		if (location.pathname === path) {
			const added = records
				.flatMap((record) => [...record.addedNodes])
				.filter((node): node is Element => node instanceof Element);
			const nextMain = added.find((node) => node.localName === 'main');

			for (const node of nextMain?.children ?? added) {
				if (getComputedStyle(node).position === 'fixed') continue;
				let target: Element | undefined = node;
				if (nextMain) {
					// The skeleton already entered: keep the swapped header still and crossfade the new content.
					for (const anim of node.getAnimations()) anim.cancel();
					// Keep Screen's title and back link still; fade only its action wrapper.
					if (node.localName === 'header') target = node.lastElementChild?.children[1];
					else spot ??= node;
				} else if (added.some((other) => other !== node && other.contains(node))) continue;
				else if (node.parentElement === parent) spot ??= node;
				if (target && !target.getAnimations().length) fadeIn(target);
			}
		}

		if (spot) {
			const rect = spot.getBoundingClientRect();
			delete shapes.dataset.skeleton;
			// Cancel a negative top margin so leaving shapes stay where they sat.
			shapes.style.cssText = `position:fixed;left:${rect.left}px;top:calc(${rect.top}px - ${getComputedStyle(spot).marginTop});width:${rect.width}px;z-index:0`;
			fadeOut(shapes, () => breath?.cancel());
		} else breath?.cancel();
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
