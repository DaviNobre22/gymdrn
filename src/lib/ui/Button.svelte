<script lang="ts">
import type { Snippet } from 'svelte';

type Props = {
	variant?: 'primary' | 'quiet';
	href?: string;
	type?: 'button' | 'submit' | 'reset';
	disabled?: boolean;
	onclick?: (event: MouseEvent) => void;
	class?: string;
	children: Snippet;
};

let {
	variant = 'primary',
	href,
	type = 'button',
	disabled = false,
	onclick,
	class: className = '',
	children,
}: Props = $props();

const classes = $derived(
	`btn btn-${variant} pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-control px-5 text-base font-semibold select-none ${className}`,
);
</script>

{#if href}
	<a {href} {onclick} class={classes}> {@render children()} </a>
{:else}
	<button {type} {disabled} {onclick} class={classes}>
		{@render children()}
	</button>
{/if}

<style>
.btn-primary {
	background-color: var(--color-primary);
	color: var(--color-on-primary);
}

.btn-quiet {
	background-color: transparent;
	color: var(--color-ink);
	border: 1px solid var(--color-line);
}

.btn:disabled {
	opacity: 0.5;
	pointer-events: none;
}

@media (hover: hover) and (pointer: fine) {
	.btn-primary:hover {
		background-color: color-mix(in srgb, var(--color-primary) 88%, var(--color-ground));
	}

	.btn-quiet:hover {
		background-color: var(--color-fill);
	}
}
</style>
