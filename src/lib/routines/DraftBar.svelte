<script lang="ts">
import { onMount } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { Result } from '#lib/routines/editor.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import { takePlace } from '#lib/ui/bar.ts';
import Sheet from '#lib/ui/Sheet.svelte';

let {
	empty,
	saving,
	onSave,
	onDiscard,
}: {
	empty: boolean;
	saving: boolean;
	onSave: () => Promise<void>;
	onDiscard: () => Promise<Result>;
} = $props();

const w = $derived(i18n.messages.workout);
const h = $derived(i18n.messages.history);
const r = $derived(i18n.messages.routines);

let barEl: HTMLElement;
let discardBtnEl = $state<HTMLElement | undefined>(undefined);
let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let discarding = $state(false);
let discardError = $state(false);

onMount(() => takePlace(barEl));

function openDiscard(): void {
	if (saving || discarding) return;
	discardError = false;
	sheet?.open(discardBtnEl);
}

async function handleSave(): Promise<void> {
	if (empty || saving || discarding) return;
	await onSave();
}

async function handleDiscard(): Promise<void> {
	if (saving || discarding) return;
	discarding = true;
	discardError = false;
	const result = await onDiscard();
	discarding = false;
	if (result === 'saved' || result === 'changed') {
		sheet?.close();
	} else {
		discardError = true;
	}
}
</script>

<div bind:this={barEl} class="draft-bar glass fixed z-10 mx-auto flex max-w-md gap-1 p-1">
	<Button
		variant="plain"
		bind:element={discardBtnEl}
		disabled={saving}
		onclick={openDiscard}
		class="min-h-14 flex-1 rounded-[20px]! px-2!"
	>
		{r.discard}
	</Button>
	<Button
		variant="primary"
		disabled={empty || saving}
		onclick={handleSave}
		class="min-h-14 flex-2 rounded-[20px]! px-2!"
	>
		{r.save}
	</Button>
</div>

<Sheet bind:this={sheet} title={r.discardTitle} locked={discarding}>
	<div class="flex flex-col gap-4">
		<p class="-mt-2 text-base text-ink-2">{r.discardText}</p>
		{#if discardError}
			<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
				{h.failed}
			</p>
		{/if}
		<div class="flex flex-col gap-2">
			<Button variant="danger" disabled={discarding} onclick={handleDiscard} class="w-full bg-fill">
				{w.discardConfirm}
			</Button>
			<Button
				variant="primary"
				disabled={discarding}
				onclick={() => sheet?.dismiss()}
				class="w-full"
			>
				{r.keepMaking}
			</Button>
		</div>
	</div>
</Sheet>

<style>
.draft-bar {
	right: max(0.75rem, env(safe-area-inset-right));
	bottom: var(--tab-bar-gap);
	left: max(0.75rem, env(safe-area-inset-left));
}
</style>
