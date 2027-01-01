<script lang="ts">
import type { Snippet } from 'svelte';
import type { HTMLButtonAttributes } from 'svelte/elements';

type Props = Omit<HTMLButtonAttributes, 'class' | 'onclick'> & {
	/**
	 * Primary is the one main action of a screen. Quiet is flat grey, and danger, which deletes
	 * something, flat red: none is taken for text. The rows have no colour of their own: only for a
	 * menu, inside its grey group.
	 */
	variant?: 'primary' | 'quiet' | 'danger' | 'row' | 'danger-row';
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

const shape = $derived(
	variant === 'row' || variant === 'danger-row'
		? 'min-h-14 justify-start gap-3'
		: 'flat min-h-12 justify-center gap-2 rounded-control',
);
const classes = $derived(
	`btn ${variant} ${shape} pressable inline-flex items-center text-base font-[560] select-none ${icon ? 'w-12 shrink-0' : 'px-4'} ${className}`,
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
	--color-flat: var(--color-primary);
	--color-flat-press: color-mix(in srgb, var(--color-primary) 88%, var(--color-ground));
	--shadow: var(--lift);
	color: var(--color-on-primary);
}

.danger,
.danger-row {
	color: var(--color-danger);
}

.danger {
	--color-flat: var(--color-danger-soft);
	--color-flat-press: var(--color-danger);
}

.danger:active {
	color: var(--color-ground);
}

.row:active,
.danger-row:active {
	background-color: var(--color-fill);
}

.btn:is(:disabled, [aria-disabled="true"]) {
	opacity: 0.5;
	pointer-events: none;
}

@media (hover: hover) and (pointer: fine) {
	.danger:hover {
		color: var(--color-ground);
	}

	.row:hover,
	.danger-row:hover {
		background-color: var(--color-fill);
	}
}
</style>
