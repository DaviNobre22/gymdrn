<script lang="ts" generics="T extends string">
import type { Snippet } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Icon from './Icon.svelte';
import Sheet from './Sheet.svelte';

let {
	title,
	options,
	value,
	onchoose,
	picture,
}: {
	title: string;
	/** `count` is how many exercises choosing it would leave. */
	options: () => readonly { value: T; label: string; count: number }[];
	value: T | '';
	onchoose: (value: T | '') => void;
	picture: Snippet<[T]>;
} = $props();

let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let isOpen = $state(false);
// Counted when it opens, not for every letter typed in the search.
const shown = $derived(isOpen ? options() : []);

export function open(opener?: HTMLElement | null): void {
	isOpen = true;
	sheet?.open(opener);
}

function choose(next: T): void {
	onchoose(next === value ? '' : next);
	sheet?.dismiss();
}
</script>

<Sheet bind:this={sheet} {title}>
	<div class="grid grid-cols-3 gap-2">
		{#each shown as option (option.value)}
			<button
				type="button"
				aria-pressed={value === option.value}
				aria-label="{option.label}, {i18n.messages.exercises.results(option.count)}"
				disabled={option.count === 0 && value !== option.value}
				onclick={() => choose(option.value)}
				class="option pressable relative flex min-h-24 flex-col items-center justify-start gap-1 rounded-card bg-fill px-1 pt-3 pb-2 text-center text-ink"
			>
				{@render picture(option.value)}
				<span class="text-sm leading-tight font-semibold">{option.label}</span>
				<span class="text-xs leading-tight text-ink-2">{option.count}</span>
				{#if value === option.value}
					<Icon name="check" class="absolute top-2 right-2 size-4" />
				{/if}
			</button>
		{/each}
	</div>
</Sheet>

<style>
.option {
	border: 2px solid transparent;
}

.option[aria-pressed="true"] {
	border-color: var(--color-ink);
}

.option:disabled {
	opacity: 0.4;
}

@media (hover: hover) and (pointer: fine) {
	.option:not(:disabled):hover {
		background-color: color-mix(in srgb, var(--color-ink) 9%, transparent);
	}
}
</style>
