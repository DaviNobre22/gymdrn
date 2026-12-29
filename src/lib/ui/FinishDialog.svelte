<script lang="ts">
import { tick } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';

let {
	onFinished,
	onDiscarded,
}: {
	onFinished: () => void;
	onDiscarded: () => void;
} = $props();

const w = $derived(i18n.messages.workout);
// The last ones while the workout was open: the sheet is still on screen after it is gone.
let lastCounts = { done: 0, notDone: 0 };
const counts = $derived.by(() => {
	const { status, doneCount: done, notDoneCount: notDone } = workoutStore;
	if (status === 'open') lastCounts = { done, notDone };
	return lastCounts;
});
const doneCount = $derived(counts.done);
const notDoneCount = $derived(counts.notDone);

const uid = $props.id();
const nameId = `${uid}-name`;

let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let isDiscarding = $state(false);
let doneWhenAsked = 0;
let name = $state('');
let busy = $state(false);
let finishError = $state(false);
let discardError = $state(false);

// The message is behind the sheet, and what it asked about has changed.
$effect(() => {
	if (workoutStore.actionError === 'changedElsewhere') {
		sheet?.close();
	}
});

// A set was saved after the question: ask again, now with that set counted.
$effect(() => {
	if (!isDiscarding || busy || doneCount <= doneWhenAsked) return;
	isDiscarding = false;
	void tick().then(() => sheet?.focusTitle());
});

export function open(trigger?: HTMLElement | null): void {
	isDiscarding = false;
	name = workoutStore.workout?.name ?? '';
	finishError = false;
	discardError = false;
	busy = false;
	sheet?.open(trigger);
}

async function askDiscard(): Promise<void> {
	discardError = false;
	doneWhenAsked = doneCount;
	isDiscarding = true;
	// The button that had the focus is gone.
	await tick();
	sheet?.focusTitle();
}

async function confirmFinish(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (busy || doneCount === 0) return;
	busy = true;
	finishError = false;
	const ok = await workoutStore.finish(name);
	busy = false;
	if (ok) {
		sheet?.close();
		onFinished();
	} else {
		finishError = true;
	}
}

async function confirmDiscard(): Promise<void> {
	if (busy) return;
	busy = true;
	discardError = false;
	const ok = await workoutStore.discard();
	busy = false;
	if (ok) {
		sheet?.close();
		onDiscarded();
	} else {
		discardError = true;
	}
}
</script>

{#snippet problem(text: string)}
	<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
		{text}
	</p>
{/snippet}

<Sheet bind:this={sheet} title={isDiscarding ? w.discardTitle : w.finishTitle} locked={busy}>
	{#if isDiscarding}
		<div class="flex flex-col gap-2">
			{#if discardError}
				{@render problem(w.discardFailed)}
			{/if}
			<Button
				variant="danger"
				disabled={busy}
				onclick={confirmDiscard}
				class="w-full border border-danger"
			>
				{w.discardConfirm}
			</Button>
			<Button variant="quiet" disabled={busy} onclick={() => sheet?.dismiss()} class="w-full">
				{w.keepGoing}
			</Button>
		</div>
	{:else}
		<form class="flex flex-col gap-4" onsubmit={confirmFinish}>
			<div class="-mt-2 flex flex-col gap-1 text-base text-ink-2">
				{#if doneCount === 0}
					<p>{w.noneDone}</p>
				{:else}
					<p>{w.doneCount(doneCount)}</p>
					{#if notDoneCount > 0}
						<p>{w.notDoneCount(notDoneCount)}</p>
					{/if}
				{/if}
			</div>

			{#if doneCount > 0}
				<div class="flex flex-col gap-2">
					<label for={nameId} class="text-sm font-semibold text-ink">{w.name}</label>
					<input id={nameId} type="text" bind:value={name} class="field">
				</div>
			{/if}

			{#if finishError}
				{@render problem(w.finishFailed)}
			{/if}

			<div class="flex flex-col gap-2">
				{#if doneCount > 0}
					<Button type="submit" disabled={busy} class="w-full">{w.finishConfirm}</Button>
				{/if}
				<Button variant="quiet" disabled={busy} onclick={() => sheet?.dismiss()} class="w-full">
					{w.keepGoing}
				</Button>
				<Button variant="danger" disabled={busy} onclick={askDiscard} class="w-full">
					{w.discard}
				</Button>
			</div>
		</form>
	{/if}
</Sheet>
