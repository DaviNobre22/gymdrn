<script module lang="ts">
export interface FilterOption<T extends string> {
	value: T;
	label: string;
	/** How many exercises choosing it would leave. */
	count: number;
}

export interface FilterSection<T extends string> {
	/** Everything in the section at once, beside its name. */
	all?: FilterOption<T> | undefined;
	options: readonly FilterOption<T>[];
}
</script>

<script lang="ts" generics="T extends string">
import type { Snippet } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Icon from './Icon.svelte';
import Sheet from './Sheet.svelte';

let {
	title,
	sections,
	value,
	onchoose,
	picture,
}: {
	title: string;
	sections: () => readonly FilterSection<T>[];
	value: T | '';
	onchoose: (value: T | '') => void;
	picture: Snippet<[T]>;
} = $props();

const messages = $derived(i18n.messages.exercises);
let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
// Counted when it opens, not for every letter typed in the search.
let shown = $state.raw<readonly FilterSection<T>[]>([]);

export function open(opener?: HTMLElement | null): void {
	shown = sections();
	sheet?.open(opener);
}

function choose(next: T): void {
	onchoose(next === value ? '' : next);
	sheet?.dismiss();
}
</script>

{#snippet choice(option: FilterOption<T>, isAll: boolean)}
	<button
		type="button"
		aria-pressed={value === option.value}
		aria-label={isAll
			? `${messages.all} ${messages.results(option.count)}: ${option.label}`
			: `${option.label}, ${messages.results(option.count)}`}
		disabled={option.count === 0 && value !== option.value}
		onclick={() => choose(option.value)}
		class={[
			'option pressable relative bg-fill text-ink',
			isAll
				? 'all flex items-center rounded-control text-sm font-semibold'
				: 'tile flex flex-col items-center gap-1 rounded-card text-center',
		]}
	>
		{#if isAll}
			{messages.all}
			<span class="font-normal text-ink-2">{option.count}</span>
		{:else}
			{@render picture(option.value)}
			<span class="text-sm leading-tight font-semibold">{option.label}</span>
			<span class="text-xs text-ink-2">{option.count}</span>
		{/if}
		{#if value === option.value}
			<Icon name="check" class={isAll ? 'mark' : 'mark absolute'} />
		{/if}
	</button>
{/snippet}

<Sheet bind:this={sheet} {title}>
	<div class="flex flex-col gap-3">
		{#each shown as { all, options }, index (index)}
			<div class="flex flex-col gap-2">
				{#if all}
					<div class="flex items-center justify-between">
						<h3 class="text-base font-semibold">{all.label}</h3>
						{@render choice(all, true)}
					</div>
				{/if}
				<div class="tiles">
					{#each options as option (option.value)}
						{@render choice(option, false)}
					{/each}
				</div>
			</div>
		{/each}
	</div>
</Sheet>

<style>
.option {
	border: 2px solid transparent;
	line-height: 1.25;
}

.tiles {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.5rem;
}

.tile {
	min-height: 6rem;
	padding: 0.625rem 0.25rem 0.5rem;
}

.all {
	min-height: 2.75rem;
	gap: 0.375rem;
	padding-inline: 0.75rem;
}

.option :global(.mark) {
	width: 1rem;
	height: 1rem;
}

.tile :global(.mark) {
	top: 0.5rem;
	right: 0.5rem;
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
