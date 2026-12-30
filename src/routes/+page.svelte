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
import { messageTimer } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { type SetField, workoutStore } from '#lib/workout/store.svelte.ts';
import { afterNavigate, beforeNavigate } from '$app/navigation';

const w = $derived(i18n.messages.workout);
const r = $derived(i18n.messages.routines);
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
let savedState = $state.raw<{ forId: string; canSave: boolean } | null>(null);
let wantFocusStart = false;
let startGuardAt = -Infinity;
let workoutGuardAt = -Infinity;
const blockRefs: Record<string, ReturnType<typeof ExerciseBlock> | undefined> = {};

function exerciseName(id: string): string {
	const item = workoutStore.exercisesById[id];
	return item ? item[i18n.language] : w.unknownExercise;
}

const savedNotice = $derived(workoutStore.savedNotice);
const savedReady = $derived(Boolean(savedNotice && savedState?.forId === savedNotice.id));
const canSaveAsRoutine = $derived(Boolean(savedReady && savedState?.canSave));

const news = $derived.by(() => {
	const item = workoutStore.undoItem;
	if (item) {
		return {
			kind: 'removed' as const,
			text: item.kind === 'set' ? w.removedSet : w.removedExercise(exerciseName(item.exerciseId)),
			of: item,
			action: undoAction,
		};
	}
	if (savedNotice && savedReady) {
		return {
			kind: 'saved' as const,
			text: w.saved,
			of: savedNotice.id,
			action: canSaveAsRoutine ? saveRoutineAction : undefined,
			saveHref: canSaveAsRoutine
				? `/routines/new?from=${encodeURIComponent(savedNotice.id)}`
				: undefined,
		};
	}
	if (routineNotice) {
		return {
			kind: routineNotice === 'saved' ? ('saved' as const) : ('removed' as const),
			text: routineNotice === 'saved' ? r.saved : r.deleted,
			of: routineNotice,
		};
	}
	return null;
});

let lastSaveHref = '';
const saveHref = $derived.by(() => {
	if (news?.saveHref) lastSaveHref = news.saveHref;
	return lastSaveHref;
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
		workoutStore.dismissProblem();
		routineNotice = null;
	}
});

$effect(() => {
	if (!routineNotice) return;
	const timer = messageTimer(() => {
		routineNotice = null;
	});
	timer.start();
	return timer.stop;
});

$effect(() => {
	if (!savedNotice || !savedReady || canSaveAsRoutine) return;
	const timer = messageTimer(() => {
		workoutStore.dismissSavedNotice();
	});
	timer.start();
	return timer.stop;
});

// The rows were read again from the phone: what is still being typed was for the old ones.
$effect(() => {
	if (workoutStore.actionError !== 'changedElsewhere') return;
	// First, because closing can give the focus back to a field.
	optionsSheet?.close();
	const field = document.activeElement;
	if (field instanceof HTMLInputElement) field.blur();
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

async function handleRemove(): Promise<void> {
	if (!optionsFor) return;
	const { exerciseId, setId } = optionsFor;
	optionsSheet?.close();
	if (setId) workoutStore.removeSet(exerciseId, setId);
	else workoutStore.removeExercise(exerciseId);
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
	routineNotice = null;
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

{#snippet undoAction()}
	<Button variant="quiet" bind:element={undoBtnEl} onclick={handleUndo}>{w.undo}</Button>
{/snippet}

{#snippet saveRoutineAction()}
	<Button variant="quiet" href={saveHref} onclick={(event) => guard(startGuardAt, event)}>
		{r.saveAs}
	</Button>
{/snippet}

{#snippet retryAction()}
	<Button variant="quiet" onclick={() => void workoutStore.retry()}>{w.dock.retry}</Button>
{/snippet}

{#snippet dismissAction()}
	<Button variant="quiet" onclick={() => workoutStore.dismissProblem()}>{w.dismiss}</Button>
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
				onStart={handleStart}
				onReady={handleStartReady}
				onSaved={(state) => (savedState = state)}
			/>
		</div>
	{:else if workoutStore.status === 'open' && workoutStore.workout}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div onclickcapture={(event) => guard(workoutGuardAt, event)} class="flex flex-col gap-8">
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

	<!-- Outside the swapped screens, so they can leave after one closes. -->
	<Toast
		open={!!news}
		text={news?.text ?? ''}
		kind={news?.kind ?? 'saved'}
		of={news?.of}
		action={news?.action}
	/>
	<Toast
		open={!!workoutStore.actionError}
		text={problem}
		kind="problem"
		of={workoutStore.errorSeq}
		action={workoutStore.actionError === 'actionFailed' ? retryAction : dismissAction}
	/>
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
