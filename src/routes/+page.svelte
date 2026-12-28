<script lang="ts">
import { onMount, tick } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import ExerciseBlock from '#lib/ui/ExerciseBlock.svelte';
import FinishDialog from '#lib/ui/FinishDialog.svelte';
import Screen from '#lib/ui/Screen.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { afterNavigate, beforeNavigate } from '$app/navigation';

const w = $derived(i18n.messages.workout);
const exerciseIds = $derived(workoutStore.workout?.exerciseIds ?? []);
const problem = $derived(workoutStore.actionError ? w[workoutStore.actionError] : '');

let finishBtnEl = $state<HTMLButtonElement | undefined>(undefined);
let finishDialogRef = $state<ReturnType<typeof FinishDialog> | undefined>(undefined);
let undoBtnEl = $state<HTMLButtonElement | undefined>(undefined);
let startWrapEl = $state<HTMLDivElement | undefined>(undefined);
const blockRefs: Record<string, ReturnType<typeof ExerciseBlock> | undefined> = {};

function exerciseName(id: string): string {
	const item = workoutStore.exercisesById[id];
	return item ? item[i18n.language] : w.unknownExercise;
}

const undoText = $derived.by(() => {
	const item = workoutStore.undoItem;
	if (!item) return '';
	if (item.kind === 'set') return w.removedSet;
	return w.removedExercise(exerciseName(item.exerciseId));
});

onMount(() => {
	void workoutStore.load();
});

// After the navigation, which would otherwise undo the scroll and the focus.
afterNavigate(async () => {
	const added = workoutStore.takeAdded();
	if (!added) return;
	await tick();
	blockRefs[added]?.reveal();
});

beforeNavigate(({ to }) => {
	if (to?.url.pathname !== '/') {
		workoutStore.dismissSavedNotice();
		workoutStore.dismissChangeNotice();
	}
});

// The rows were read again from the phone: what is still being typed was for the old ones.
$effect(() => {
	if (workoutStore.actionError !== 'changedElsewhere') return;
	const field = document.activeElement;
	if (field instanceof HTMLInputElement) field.blur();
});

async function handleRemoveSet(exerciseId: string, setId: string): Promise<void> {
	workoutStore.removeSet(exerciseId, setId);
	await tick();
	undoBtnEl?.focus();
}

async function handleRemoveExercise(exerciseId: string): Promise<void> {
	workoutStore.removeExercise(exerciseId);
	await tick();
	undoBtnEl?.focus();
}

async function handleUndo(): Promise<void> {
	const target = workoutStore.undo();
	if (!target) return;
	await tick();
	if (target.focusSetId) {
		blockRefs[target.focusExerciseId]?.focusSetOptions(target.focusSetId);
	} else {
		blockRefs[target.focusExerciseId]?.focusHeading();
	}
}

async function focusStart(): Promise<void> {
	await tick();
	startWrapEl?.querySelector<HTMLButtonElement>('button')?.focus();
}
</script>

{#snippet alert(place = '')}
	{#if problem}
		<div
			data-message
			class="flex items-center gap-2 rounded-control border border-danger bg-ground py-1 pr-1 pl-4 {place}"
		>
			<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">{problem}</p>
			{#if workoutStore.actionError === 'changedElsewhere'}
				<button
					type="button"
					onclick={() => workoutStore.dismissChangeNotice()}
					class="dismiss-btn pressable inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-control px-3 text-base font-semibold text-ink select-none"
				>
					{w.dismiss}
				</button>
			{/if}
		</div>
	{/if}
{/snippet}

<Screen title={i18n.messages.shell.tabs.workout}>
	{#snippet action()}
		{#if workoutStore.status === 'open'}
			<button
				bind:this={finishBtnEl}
				type="button"
				onclick={() => finishDialogRef?.open(finishBtnEl)}
				class="pressable inline-flex min-h-12 items-center justify-center rounded-control border px-4 text-base font-semibold select-none {exerciseIds.length
					? 'finish-primary border-primary bg-primary text-on-primary'
					: 'finish-quiet border-line text-ink'}"
			>
				{w.finish}
			</button>
		{/if}
	{/snippet}

	{#if workoutStore.status === 'failed'}
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-ink-2">{w.loadFailed}</p>
			<Button variant="quiet" onclick={() => workoutStore.load()}>
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
	{:else if workoutStore.status === 'none'}
		<div bind:this={startWrapEl} class="flex flex-col items-start gap-4">
			{#if workoutStore.savedNotice}
				<p role="status" class="text-base font-medium text-ink">{w.saved}</p>
			{/if}
			{@render alert()}
			<Button onclick={() => workoutStore.start()} class="min-h-14 w-full text-lg">
				{w.start}
			</Button>
		</div>
	{:else if workoutStore.status === 'open' && workoutStore.workout}
		<div class="flex flex-col gap-8 {workoutStore.undoItem ? 'pb-16' : ''}">
			{@render alert('sticky top-[calc(env(safe-area-inset-top)+0.5rem)] z-10')}

			{#each exerciseIds as exerciseId, index (exerciseId)}
				<ExerciseBlock
					bind:this={blockRefs[exerciseId]}
					{exerciseId}
					name={exerciseName(exerciseId)}
					sets={workoutStore.setsByExercise[exerciseId] ?? []}
					canMoveUp={index > 0}
					canMoveDown={index < exerciseIds.length - 1}
					onMoveUp={() => workoutStore.moveExercise(exerciseId, -1)}
					onMoveDown={() => workoutStore.moveExercise(exerciseId, 1)}
					onRemoveExercise={() => handleRemoveExercise(exerciseId)}
					onRemoveSet={(setId) => handleRemoveSet(exerciseId, setId)}
				/>
			{/each}

			<Button href="/workout/add" variant={exerciseIds.length ? 'quiet' : 'primary'} class="w-full">
				{w.addExercise}
			</Button>
		</div>

		{#if workoutStore.undoItem}
			<div class="undo-wrap pointer-events-none fixed inset-x-0 z-10 px-5">
				<div
					class="pointer-events-auto mx-auto flex max-w-2xl items-center justify-between gap-3 rounded-control border border-line bg-surface px-4 py-1.5 shadow-lg"
				>
					<p role="status" class="min-w-0 truncate text-sm font-medium text-ink">{undoText}</p>
					<button
						bind:this={undoBtnEl}
						type="button"
						onclick={handleUndo}
						class="undo-btn pressable inline-flex min-h-12 shrink-0 items-center justify-center rounded-control px-3 text-base font-semibold text-primary select-none"
					>
						{w.undo}
					</button>
				</div>
			</div>
		{/if}

		<FinishDialog bind:this={finishDialogRef} onFinished={focusStart} onDiscarded={focusStart} />
	{/if}
</Screen>

<style>
.undo-wrap {
	bottom: calc(var(--tab-bar-height) + env(safe-area-inset-bottom) + 0.5rem);
}

@media (hover: hover) and (pointer: fine) {
	.finish-primary:hover {
		background-color: color-mix(in srgb, var(--color-primary) 88%, var(--color-ground));
	}

	.finish-quiet:hover {
		background-color: var(--color-fill);
	}

	.dismiss-btn:hover {
		background-color: var(--color-fill);
	}

	.undo-btn:hover {
		background-color: color-mix(in srgb, var(--color-ink) 6%, var(--color-fill));
	}
}
</style>
