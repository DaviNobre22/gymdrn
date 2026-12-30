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
let isOpen = $state(false);
// Counted when it opens, not for every letter typed in the search.
const shown = $derived(isOpen ? sections() : []);

export function open(opener?: HTMLElement | null): void {
	isOpen = true;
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
		aria-label="{isAll ? `${messages.all}: ` : ''}{option.label}, {messages.results(option.count)}"
		disabled={option.count === 0 && value !== option.value}
		onclick={() => choose(option.value)}
		class={[
			'option pressable relative bg-fill text-ink',
			isAll
				? 'flex min-h-11 items-center gap-1.5 rounded-control px-3 text-sm font-semibold'
				: 'flex min-h-24 flex-col items-center justify-start gap-1 rounded-card px-1 pt-2.5 pb-2 text-center',
		]}
	>
		{#if isAll}
			{messages.all}
			<span class="font-normal text-ink-2">{option.count}</span>
		{:else}
			{@render picture(option.value)}
			<span class="text-sm leading-tight font-semibold">{option.label}</span>
			<span class="text-xs leading-tight text-ink-2">{option.count}</span>
		{/if}
		{#if value === option.value}
			<Icon name="check" class={isAll ? 'size-4' : 'absolute top-2 right-2 size-4'} />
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
				<div class="grid grid-cols-3 gap-2">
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
