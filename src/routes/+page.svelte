<script lang="ts">
import { onMount, tick } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { takeRoutineNotice, takeRoutineStarted } from '#lib/routines/list-state.ts';
import StartRoutines from '#lib/routines/StartRoutines.svelte';
import Button from '#lib/ui/Button.svelte';
import Dock from '#lib/ui/Dock.svelte';
import ExerciseBlock from '#lib/ui/ExerciseBlock.svelte';
import FinishDialog from '#lib/ui/FinishDialog.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { type SetField, workoutStore } from '#lib/workout/store.svelte.ts';
import { afterNavigate, beforeNavigate } from '$app/navigation';

const w = $derived(i18n.messages.workout);
const exerciseIds = $derived(workoutStore.workout?.exerciseIds ?? []);
const currentSet = $derived(workoutStore.current);
const noSets = $derived(workoutStore.doneCount === 0 && workoutStore.notDoneCount === 0);
const problem = $derived(workoutStore.actionError ? w[workoutStore.actionError] : '');

let finishBtnEl = $state<HTMLElement | undefined>(undefined);
let menuBtnEl = $state<HTMLElement | undefined>(undefined);
let finishDialogRef = $state<ReturnType<typeof FinishDialog> | undefined>(undefined);
let undoBtnEl = $state<HTMLElement | undefined>(undefined);
let optionsSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let navSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
// As it was when the sheet opened: it is still on screen after the change it made.
let optionsFor = $state.raw<{
	exerciseId: string;
	setId?: string;
	title: string;
	isFirst: boolean;
	isLast: boolean;
} | null>(null);
const TAP_GUARD_MS = 400;

let startWrapEl = $state<HTMLDivElement | undefined>(undefined);
let routineNotice = $state<'deleted' | 'saved' | null>(null);
let wantFocusStart = false;
let startGuardAt = -Infinity;
let workoutGuardAt = -Infinity;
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
	routineNotice = takeRoutineNotice();
	void workoutStore.load();
});

// After the navigation, which would otherwise undo the scroll and the focus.
afterNavigate(async () => {
	routineNotice = takeRoutineNotice() ?? routineNotice;
	const added = workoutStore.takeAdded();
	// On the screen of its routine.
	const justStarted = takeRoutineStarted() && workoutStore.status === 'open';
	if (added) {
		await tick();
		blockRefs[added]?.reveal();
	} else if (justStarted) {
		await showStarted();
	}
});

beforeNavigate(({ to }) => {
	if (to?.url.pathname !== '/') {
		workoutStore.dismissSavedNotice();
		workoutStore.dismissChangeNotice();
		routineNotice = null;
	}
});

// Drop a routine notice arriving while a workout is open so it cannot surface after.
$effect(() => {
	if (workoutStore.status === 'open' && routineNotice) routineNotice = null;
});

// The rows were read again from the phone: what is still being typed was for the old ones.
$effect(() => {
	if (workoutStore.actionError !== 'changedElsewhere') return;
	// First, because closing can give the focus back to a field.
	optionsSheet?.close();
	const field = document.activeElement;
	if (field instanceof HTMLInputElement) field.blur();
});

// Nothing that gets the focus may hide behind the undo message.
$effect(() => {
	if (!workoutStore.undoItem) return;
	const root = document.documentElement;
	root.style.setProperty('--toast-space', '4rem');
	return () => root.style.removeProperty('--toast-space');
});

function openOptions(opener: HTMLElement | undefined, exerciseId: string, setId?: string): void {
	const at = exerciseIds.indexOf(exerciseId);
	const sets = workoutStore.setsByExercise[exerciseId] ?? [];
	const setNumber = sets.findIndex(({ id }) => id === setId) + 1;
	const name = exerciseName(exerciseId);
	optionsFor = {
		exerciseId,
		setId,
		title: setId ? `${w.set(setNumber)} · ${name}` : name,
		isFirst: at === 0,
		isLast: at === exerciseIds.length - 1,
	};
	optionsSheet?.open(opener);
}

async function handleMove(by: -1 | 1): Promise<void> {
	if (!optionsFor) return;
	const { exerciseId } = optionsFor;
	optionsSheet?.close();
	workoutStore.moveExercise(exerciseId, by);
	await tick();
	blockRefs[exerciseId]?.followOptions();
}

function handleRemove(): void {
	if (!optionsFor) return;
	const { exerciseId, setId } = optionsFor;
	optionsSheet?.close();
	if (setId) void handleRemoveSet(exerciseId, setId);
	else void handleRemoveExercise(exerciseId);
}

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
		blockRefs[target.focusExerciseId]?.focusOptions();
	}
}

function handleLeftWorkout(): void {
	startGuardAt = performance.now();
	wantFocusStart = true;
}

async function handleStartReady(): Promise<void> {
	if (!wantFocusStart) return;
	wantFocusStart = false;
	await tick();
	startWrapEl?.querySelector<HTMLButtonElement>('[data-start]')?.focus();
}

function guard(at: number, event: MouseEvent): void {
	if (event.timeStamp - at >= TAP_GUARD_MS) return;
	event.preventDefault();
	event.stopPropagation();
}

async function handleStart(routineId?: string): Promise<boolean> {
	routineNotice = null;
	const ok = await workoutStore.start(routineId);
	if (ok) await showStarted();
	return ok;
}

/** A second tap on Start must not land on a set that took its place. */
async function showStarted(): Promise<void> {
	workoutGuardAt = performance.now();
	await tick();
	const firstId = workoutStore.workout?.exerciseIds[0];
	if (firstId) blockRefs[firstId]?.reveal();
}

function revealCurrent(exerciseId: string, setId: string): void {
	blockRefs[exerciseId]?.revealSet(setId);
}

function focusSetField(exerciseId: string, setId: string, field: SetField): void {
	blockRefs[exerciseId]?.focusSetField(setId, field);
}
</script>

{#snippet alert(place = '')}
	{#if problem}
		<div
			data-message
			class="flex items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4 {place}"
		>
			<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">{problem}</p>
			{#if workoutStore.actionError === 'changedElsewhere'}
				<Button variant="plain" onclick={() => workoutStore.dismissChangeNotice()} class="shrink-0">
					{w.dismiss}
				</Button>
			{/if}
		</div>
	{/if}
{/snippet}

<Screen title={i18n.messages.shell.tabs.workout}>
	{#snippet action()}
		{#if workoutStore.status === 'open'}
			<div class="flex items-center gap-2">
				<Button
					variant="quiet"
					bind:element={finishBtnEl}
					onclick={() => finishDialogRef?.open(finishBtnEl)}
				>
					{w.finish}
				</Button>
				<Button
					variant="quiet"
					icon
					bind:element={menuBtnEl}
					aria-label={w.menu}
					aria-haspopup="dialog"
					onclick={() => navSheet?.open(menuBtnEl)}
				>
					<Icon name="list" />
				</Button>
			</div>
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
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div
			bind:this={startWrapEl}
			onclickcapture={(event) => guard(startGuardAt, event)}
			class="flex flex-col items-start gap-4"
		>
			<StartRoutines
				{routineNotice}
				problem={alert}
				onStart={handleStart}
				onReady={handleStartReady}
			/>
		</div>
	{:else if workoutStore.status === 'open' && workoutStore.workout}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div
			onclickcapture={(event) => guard(workoutGuardAt, event)}
			class="flex flex-col gap-8 {workoutStore.undoItem ? 'pb-16' : ''}"
		>
			{@render alert('sticky top-[calc(env(safe-area-inset-top)+0.5rem)] z-10')}

			{#if exerciseIds.length === 0}
				<p class="text-base text-ink-2">{w.empty}</p>
			{/if}

			{#each exerciseIds as exerciseId (exerciseId)}
				<ExerciseBlock
					bind:this={blockRefs[exerciseId]}
					{exerciseId}
					name={exerciseName(exerciseId)}
					sets={workoutStore.setsByExercise[exerciseId] ?? []}
					currentSetId={currentSet?.exerciseId === exerciseId ? currentSet.entry.id : null}
					onOptions={(opener) => openOptions(opener, exerciseId)}
					onSetOptions={(setId, opener) => openOptions(opener, exerciseId, setId)}
				/>
			{/each}

			{#if !noSets}
				<Button href="/workout/add" variant="quiet" class="w-full">
					<Icon name="plus" />
					{w.addExercise}
				</Button>
			{/if}
		</div>

		{#if workoutStore.undoItem}
			<div class="undo-wrap pointer-events-none fixed inset-x-0 z-10 px-3">
				<div
					class="glass pointer-events-auto mx-auto flex max-w-md items-center justify-between gap-3 py-1 pr-1 pl-4"
				>
					<p role="status" class="min-w-0 truncate text-sm font-medium text-ink">{undoText}</p>
					<Button
						variant="plain"
						bind:element={undoBtnEl}
						onclick={handleUndo}
						class="shrink-0 rounded-[20px]!"
					>
						{w.undo}
					</Button>
				</div>
			</div>
		{/if}

		<Sheet bind:this={optionsSheet} title={optionsFor?.title ?? ''}>
			<div class="flex flex-col divide-y divide-line overflow-hidden rounded-control bg-fill">
				{#if !optionsFor?.setId}
					<Button
						variant="plain"
						disabled={optionsFor?.isFirst}
						onclick={() => handleMove(-1)}
						class="min-h-14! justify-start! gap-3! rounded-none!"
					>
						<Icon name="arrow-up" />
						{w.moveUp}
					</Button>
					<Button
						variant="plain"
						disabled={optionsFor?.isLast}
						onclick={() => handleMove(1)}
						class="min-h-14! justify-start! gap-3! rounded-none!"
					>
						<Icon name="arrow-down" />
						{w.moveDown}
					</Button>
				{/if}
				<Button
					variant="danger"
					onclick={handleRemove}
					class="min-h-14! justify-start! gap-3! rounded-none!"
				>
					<Icon name="trash" />
					{optionsFor?.setId ? w.removeSet : w.removeExercise}
				</Button>
			</div>
		</Sheet>
		<Sheet bind:this={navSheet} title={w.goTo}>
			<div class="flex flex-col gap-3">
				<p class="-mt-2 text-base text-ink-2">{w.staysOpen}</p>
				<div class="flex flex-col divide-y divide-line overflow-hidden rounded-control bg-fill">
					{#each ['exercises', 'history', 'settings'] as const as tab (tab)}
						<Button
							variant="plain"
							href="/{tab}"
							onclick={() => navSheet?.close()}
							class="min-h-14! justify-start! gap-3! rounded-none!"
						>
							<Icon name={tab} />
							{i18n.messages.shell.tabs[tab]}
						</Button>
					{/each}
				</div>
			</div>
		</Sheet>
	{:else}
		<Skeleton><div class="h-14 rounded-control bg-fill"></div></Skeleton>
	{/if}

	<!-- Outside the open workout, so it can slide out after finishing it. -->
	<FinishDialog
		bind:this={finishDialogRef}
		onFinished={handleLeftWorkout}
		onDiscarded={handleLeftWorkout}
	/>
</Screen>

{#if workoutStore.status === 'open' && workoutStore.workout}
	<Dock
		onFinish={(opener) => finishDialogRef?.open(opener)}
		onRevealCurrent={revealCurrent}
		onFocusField={focusSetField}
	/>
{/if}

<style>
.undo-wrap {
	bottom: calc(var(--tab-bar-space) + 0.5rem);
}
</style>
