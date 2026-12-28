<script lang="ts">
import type { Snippet } from 'svelte';
import type { HTMLButtonAttributes } from 'svelte/elements';

type Props = Omit<HTMLButtonAttributes, 'class' | 'onclick'> & {
	/** Primary is the one main action of a screen. Danger deletes something. */
	variant?: 'primary' | 'quiet' | 'plain' | 'danger';
	/** Holds only an icon, so it needs an `aria-label`. */
	icon?: boolean;
	href?: string;
	onclick?: (event: MouseEvent) => void;
	element?: HTMLElement;
	class?: string;
	children: Snippet;
};

let {
	variant = 'primary',
	icon = false,
	href,
	type = 'button',
	disabled = false,
	onclick,
	element = $bindable(),
	class: className = '',
	children,
	...rest
}: Props = $props();

const classes = $derived(
	`btn ${variant} pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-control text-base font-[560] select-none ${icon ? 'w-12 shrink-0' : 'px-4'} ${className}`,
);
</script>

{#if href}
	<a bind:this={element} {href} {onclick} aria-label={rest['aria-label']} class={classes}>
		{@render children()}
	</a>
{:else}
	<button bind:this={element} {type} {disabled} {onclick} {...rest} class={classes}>
		{@render children()}
	</button>
{/if}

<style>
.btn {
	color: var(--color-ink);
}

.primary {
	background-color: var(--color-primary);
	color: var(--color-on-primary);
}

.quiet {
	background-color: var(--color-fill);
}

.danger {
	color: var(--color-danger);
}

.quiet:active {
	background-color: var(--color-fill-press);
}

.plain:active,
.danger:active {
	background-color: var(--color-fill);
}

.btn:is(:disabled, [aria-disabled="true"]) {
	opacity: 0.5;
	pointer-events: none;
}

@media (hover: hover) and (pointer: fine) {
	.primary:hover {
		background-color: color-mix(in srgb, var(--color-primary) 88%, var(--color-ground));
	}

	.quiet:hover {
		background-color: var(--color-fill-press);
	}

	.plain:hover,
	.danger:hover {
		background-color: var(--color-fill);
	}
}
</style>
