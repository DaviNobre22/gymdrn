<script lang="ts">
import { onMount } from 'svelte';
import { picks } from '#lib/exercises/picks.svelte.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from './Button.svelte';
import { takePlace } from './bar.ts';

let { onAdd }: { onAdd: (exercises: readonly Exercise[]) => void } = $props();

const ex = $derived(i18n.messages.exercises);

let barEl: HTMLElement;
onMount(() => takePlace(barEl));

function clear(): void {
	picks.clear();
	// This button goes away. Not to the search, which would open the keyboard.
	document.querySelector<HTMLElement>('main:not([hidden]) h1')?.focus({ preventScroll: true });
}
</script>

<div bind:this={barEl} class="pick-bar glass fixed z-10 mx-auto flex max-w-md gap-1 p-1">
	<Button variant="quiet" onclick={clear} class="min-h-14 flex-1 rounded-[20px]! px-2!">
		{ex.clearPicked}
	</Button>
	<Button
		variant="primary"
		onclick={() => onAdd(picks.list)}
		class="min-h-14 flex-2 rounded-[20px]! px-2!"
	>
		{ex.addPicked(picks.list.length)}
	</Button>
</div>

<style>
/* In place of the tab bar. Said here and not in the layout, whose code is in the first load. */
:global(body:has(.pick-bar:not([data-leaving])) .tab-bar) {
	visibility: hidden;
}

.pick-bar {
	right: max(0.75rem, env(safe-area-inset-right));
	bottom: var(--tab-bar-gap);
	left: max(0.75rem, env(safe-area-inset-left));
}
</style>
