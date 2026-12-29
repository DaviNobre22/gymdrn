<script lang="ts">
import type { Snippet } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';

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
</script>

{#if late}
	<div data-skeleton class={className}>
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
