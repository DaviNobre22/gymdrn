<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';

let {
	onFinished,
	onDiscarded,
}: {
	onFinished: () => void;
	onDiscarded: () => void;
} = $props();

const w = $derived(i18n.messages.workout);
const doneCount = $derived(workoutStore.doneCount);
const notDoneCount = $derived(workoutStore.notDoneCount);

const uid = $props.id();
const finishTitleId = `${uid}-finish-title`;
const discardTitleId = `${uid}-discard-title`;
const nameId = `${uid}-name`;

let finishDialog = $state<HTMLDialogElement | undefined>(undefined);
let discardDialog = $state<HTMLDialogElement | undefined>(undefined);
let finishTitleEl = $state<HTMLHeadingElement | undefined>(undefined);
let name = $state('');
let busy = $state(false);
let finishError = $state(false);
let discardError = $state(false);
let returnFocusEl: HTMLElement | null = null;

// The message is behind the dialog, and what it asked about has changed.
$effect(() => {
	if (workoutStore.actionError === 'changedElsewhere') {
		finishDialog?.close();
		discardDialog?.close();
	}
});

export function open(trigger?: HTMLElement | null): void {
	returnFocusEl = trigger ?? null;
	name = workoutStore.workout?.name ?? '';
	finishError = false;
	discardError = false;
	busy = false;
	finishDialog?.showModal();
	finishTitleEl?.focus();
}

function closeFinish(): void {
	finishDialog?.close();
	returnFocusEl?.focus();
}

function openDiscard(): void {
	discardError = false;
	finishDialog?.close();
	discardDialog?.showModal();
}

function cancelDiscard(): void {
	discardDialog?.close();
	returnFocusEl?.focus();
}

async function confirmFinish(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (busy || doneCount === 0) return;
	busy = true;
	finishError = false;
	const ok = await workoutStore.finish(name);
	busy = false;
	if (ok) {
		finishDialog?.close();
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
		discardDialog?.close();
		onDiscarded();
	} else {
		discardError = true;
	}
}
</script>

<dialog
	bind:this={finishDialog}
	aria-labelledby={finishTitleId}
	oncancel={(event) => {
		event.preventDefault();
		if (!busy) closeFinish();
	}}
	class="workout-dialog m-auto w-[min(calc(100vw-2rem),26rem)] rounded-card border border-line bg-surface p-5 text-ink"
>
	<form class="flex flex-col gap-4" onsubmit={confirmFinish}>
		<h2
			bind:this={finishTitleEl}
			id={finishTitleId}
			tabindex="-1"
			class="text-xl font-bold tracking-tight text-ink focus:outline-none"
		>
			{w.finishTitle}
		</h2>

		<div class="flex flex-col gap-1 text-base text-ink-2">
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
			<div class="flex flex-col gap-1.5">
				<label for={nameId} class="text-sm font-semibold text-ink">{w.name}</label>
				<input
					id={nameId}
					type="text"
					bind:value={name}
					class="h-12 w-full rounded-control border border-line bg-fill px-3 text-base text-ink"
				>
			</div>
		{/if}

		{#if finishError}
			<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
				{w.finishFailed}
			</p>
		{/if}

		<div class="flex flex-col gap-2 pt-1">
			{#if doneCount > 0}
				<Button type="submit" disabled={busy} class="w-full">{w.finishConfirm}</Button>
			{/if}
			<Button variant="quiet" disabled={busy} onclick={closeFinish} class="w-full">
				{w.keepGoing}
			</Button>
			<button
				type="button"
				disabled={busy}
				onclick={openDiscard}
				class="discard-btn pressable inline-flex min-h-12 w-full items-center justify-center rounded-control px-4 text-base font-semibold text-danger select-none"
			>
				{w.discard}
			</button>
		</div>
	</form>
</dialog>

<dialog
	bind:this={discardDialog}
	aria-labelledby={discardTitleId}
	oncancel={(event) => {
		event.preventDefault();
		if (!busy) cancelDiscard();
	}}
	class="workout-dialog m-auto w-[min(calc(100vw-2rem),26rem)] rounded-card border border-line bg-surface p-5 text-ink"
>
	<div class="flex flex-col gap-4">
		<h2 id={discardTitleId} class="text-xl font-bold tracking-tight text-ink">{w.discardTitle}</h2>

		{#if discardError}
			<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
				{w.discardFailed}
			</p>
		{/if}

		<div class="flex flex-col gap-2">
			<button
				type="button"
				disabled={busy}
				onclick={confirmDiscard}
				class="confirm-discard-btn pressable inline-flex min-h-12 w-full items-center justify-center rounded-control bg-danger px-4 text-base font-semibold text-ground select-none"
			>
				{w.discardConfirm}
			</button>
			<Button variant="quiet" disabled={busy} onclick={cancelDiscard} class="w-full">
				{w.keepGoing}
			</Button>
		</div>
	</div>
</dialog>

<style>
.workout-dialog {
	max-height: calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 2rem);
	overflow-y: auto;
}

.workout-dialog::backdrop {
	background-color: rgb(0 0 0 / 0.55);
}

@media (hover: hover) and (pointer: fine) {
	.discard-btn:hover {
		background-color: var(--color-fill);
	}

	.confirm-discard-btn:hover {
		opacity: 0.9;
	}
}
</style>
