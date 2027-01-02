<script lang="ts">
import { onMount, tick } from 'svelte';
import { formatDuration } from '#lib/history/format.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { takeRoutineNotice, takeRoutineStarted } from '#lib/routines/list-state.ts';
import StartRoutines from '#lib/routines/StartRoutines.svelte';
import Button from '#lib/ui/Button.svelte';
import Dock from '#lib/ui/Dock.svelte';
import ExerciseBlock from '#lib/ui/ExerciseBlock.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { messageTimer } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { type SetField, workoutStore } from '#lib/workout/store.svelte.ts';
import type WorkoutSheets from '#lib/workout/WorkoutSheets.svelte';
import { afterNavigate, beforeNavigate, preloadCode } from '$app/navigation';

let { hidden }: { hidden: boolean } = $props();

const w = $derived(i18n.messages.workout);
const r = $derived(i18n.messages.routines);
const title = $derived(
	workoutStore.status === 'open' && workoutStore.workout?.name.trim()
		? workoutStore.workout.name
		: i18n.messages.shell.tabs.workout,
);
const exerciseIds = $derived(workoutStore.workout?.exerciseIds ?? []);
const currentSet = $derived(workoutStore.current);
const noSets = $derived(workoutStore.doneCount === 0 && workoutStore.notDoneCount === 0);
const problem = $derived(workoutStore.actionError ? w[workoutStore.actionError] : '');

let now = $state(Date.now());
const startedAt = $derived(
	workoutStore.status === 'open' ? (workoutStore.workout?.startedAt ?? null) : null,
);
const elapsed = $derived(startedAt !== null ? formatDuration(Math.max(0, now - startedAt)) : '');

let finishBtnEl = $state<HTMLElement | undefined>(undefined);
let menuBtnEl = $state<HTMLElement | undefined>(undefined);
let sheetsRef = $state<ReturnType<typeof WorkoutSheets> | undefined>(undefined);
let SheetsComponent = $state<typeof WorkoutSheets | null>(null);
let sheetsLoading: Promise<typeof WorkoutSheets> | null = null;
let undoBtnEl = $state<HTMLElement | undefined>(undefined);
const TAP_GUARD_MS = 400;

function ensureSheets(): Promise<typeof WorkoutSheets> {
	if (SheetsComponent) return Promise.resolve(SheetsComponent);
	sheetsLoading ??= import('#lib/workout/WorkoutSheets.svelte')
		.then((mod) => {
			SheetsComponent = mod.default;
			return mod.default;
		})
		.catch((err) => {
			sheetsLoading = null;
			throw err;
		});
	return sheetsLoading;
}

function prepareOpen(): void {
	void ensureSheets().catch(() => {});
}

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
const savedReady = $derived(!!savedNotice && savedState?.forId === savedNotice.id);

const news = $derived.by(() => {
	const item = workoutStore.undoItem;
	if (item) {
		return {
			kind: 'trash' as const,
			text: item.kind === 'set' ? w.removedSet : w.removedExercise(exerciseName(item.exerciseId)),
			of: item,
			action: undoAction,
		};
	}
	if (savedReady) {
		return {
			kind: 'check' as const,
			text: w.saved,
			of: savedNotice?.id,
			action: savedState?.canSave ? saveRoutineAction : undefined,
		};
	}
	if (routineNotice) {
		return {
			kind: routineNotice === 'saved' ? ('check' as const) : ('trash' as const),
			text: routineNotice === 'saved' ? r.saved : r.deleted,
			of: routineNotice,
		};
	}
	return null;
});

onMount(() => {
	routineNotice = takeRoutineNotice();
	void workoutStore.load();
});

// After the navigation, which would otherwise undo the scroll and the focus.
afterNavigate(async ({ from, to }) => {
	if (to?.url.pathname !== '/workout') return;
	// Still here from before, so it wasn't read when it was built.
	if (from?.url.pathname === '/workout/add') void workoutStore.load();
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
	if (to?.url.pathname !== '/workout') {
		workoutStore.dismissSavedNotice();
		workoutStore.dismissProblem();
		routineNotice = null;
	}
});

$effect(() => {
	if (hidden || !news || news.action) return;
	const timer = messageTimer(
		savedReady ? workoutStore.dismissSavedNotice : () => (routineNotice = null),
	);
	timer.start();
	return timer.stop;
});

// The rows were read again from the phone: what is still being typed was for the old ones.
$effect(() => {
	if (hidden || workoutStore.actionError !== 'changedElsewhere') return;
	// First, because closing can give the focus back to a field.
	sheetsRef?.closeOptions();
	const field = document.activeElement;
	if (field instanceof HTMLInputElement) field.blur();
});

/** How long nothing else happens before the list of exercises is fetched and prepared. */
const PREPARE_MS = 300;
/** On a first visit that code still comes from the network, and starting a workout must not wait. */
const FIRST_PREPARE_MS = 3000;

$effect(() => {
	const isReady = workoutStore.status === 'open' && !!navigator.serviceWorker?.controller;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// Nothing runs while the app is in the background.
	const schedule = () => {
		clearTimeout(timer);
		if (document.visibilityState === 'hidden') return;
		timer = setTimeout(
			() => void preloadCode('/(workout)/workout/add').catch(() => {}),
			isReady ? PREPARE_MS : FIRST_PREPARE_MS,
		);
	};
	schedule();
	document.addEventListener('visibilitychange', schedule);
	return () => {
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', schedule);
	};
});

$effect(() => {
	if (workoutStore.status === 'open') prepareOpen();
});

// A sheet still open would hold the whole page while nobody can see it.
$effect(() => {
	if (!hidden) return;
	sheetsRef?.closeAll();
});

// Update elapsed duration on each minute boundary while visible; zero timers run when hidden.
$effect(() => {
	if (hidden || startedAt === null) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const schedule = () => {
		clearTimeout(timer);
		if (document.visibilityState !== 'visible') return;
		const current = Date.now();
		now = current;
		const ms = Math.max(0, current - startedAt);
		timer = setTimeout(schedule, 60_000 - (ms % 60_000));
	};
	schedule();
	document.addEventListener('visibilitychange', schedule);
	return () => {
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', schedule);
	};
});

async function openOptions(
	opener: HTMLElement | undefined,
	exerciseId: string,
	setId?: string,
): Promise<void> {
	const at = exerciseIds.indexOf(exerciseId);
	const sets = workoutStore.setsByExercise[exerciseId] ?? [];
	const setNumber = sets.findIndex(({ id }) => id === setId) + 1;
	const name = exerciseName(exerciseId);
	try {
		await ensureSheets();
		await tick();
		sheetsRef?.openOptions(opener, {
			exerciseId,
			setId,
			title: setId ? `${w.set(setNumber)} · ${name}` : name,
			isFirst: at === 0,
			isLast: at === exerciseIds.length - 1,
		});
	} catch {
		// Retry on next tap.
	}
}

async function openNav(opener?: HTMLElement | null): Promise<void> {
	try {
		await ensureSheets();
		await tick();
		sheetsRef?.openNav(opener);
	} catch {
		// Retry on next tap.
	}
}

async function openFinish(opener?: HTMLElement | null): Promise<void> {
	try {
		await ensureSheets();
		await tick();
		sheetsRef?.openFinish(opener);
	} catch {
		// Retry on next tap.
	}
}

async function handleMove(exerciseId: string, by: -1 | 1): Promise<void> {
	workoutStore.moveExercise(exerciseId, by);
	await tick();
	blockRefs[exerciseId]?.followOptions();
}

async function handleRemove(exerciseId: string, setId?: string): Promise<void> {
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
	<Button
		variant="quiet"
		href={`/routines/new?from=${encodeURIComponent(savedState?.forId ?? '')}&origin=home`}
		onclick={(event) => guard(startGuardAt, event)}
	>
		{r.saveAs}
	</Button>
{/snippet}

{#snippet retryAction()}
	<Button variant="quiet" onclick={() => void workoutStore.retry()}>{w.dock.retry}</Button>
{/snippet}

{#snippet dismissAction()}
	<Button variant="quiet" class="dismiss" onclick={() => workoutStore.dismissProblem()}
		>{w.dismiss}</Button
	>
{/snippet}

<Screen {title} {hidden}>
	{#snippet action()}
		{#if workoutStore.status === 'open'}
			<div class="flex items-center gap-2">
				<Button
					variant="quiet"
					bind:element={finishBtnEl}
					onclick={() => void openFinish(finishBtnEl)}
				>
					{w.finish}
				</Button>
				<Button
					variant="quiet"
					icon
					bind:element={menuBtnEl}
					aria-label={w.menu}
					aria-haspopup="dialog"
					onclick={() => void openNav(menuBtnEl)}
				>
					<Icon name="list" />
				</Button>
			</div>
		{:else if workoutStore.loaded}
			<div class="flex items-center gap-2">
				{#each ['exercises', 'history'] as const as tab (tab)}
					<Button variant="quiet" icon href="/{tab}" aria-label={i18n.messages.shell.tabs[tab]}>
						<Icon name={tab} />
					</Button>
				{/each}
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
				onPrepare={prepareOpen}
				onSaved={(state) => (savedState = state)}
			/>
		</div>
	{:else if workoutStore.status === 'open' && workoutStore.workout}
		<p class="-mt-4 flex items-center gap-1.5 text-sm font-medium text-ink-2 tabular-nums">
			<Icon name="timer" class="size-4 shrink-0" />
			<span class="sr-only">{w.elapsed} </span>
			<span>{elapsed}</span>
		</p>

		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div onclickcapture={(event) => guard(workoutGuardAt, event)} class="flex flex-col gap-8">
			{#if exerciseIds.length === 0}
				<p class="text-base text-ink-2">{w.empty}</p>
			{/if}

			{#each exerciseIds as exerciseId (exerciseId)}
				<ExerciseBlock
					bind:this={
						() => blockRefs[exerciseId],
						(ref) => {
							if (ref) blockRefs[exerciseId] = ref;
							else delete blockRefs[exerciseId];
						}
					}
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
	{:else}
		<Skeleton><div class="h-14 rounded-control bg-fill"></div></Skeleton>
	{/if}

	<!-- Outside the swapped screens, so they can leave after one closes. -->
	{#if !hidden}
		<Toast
			open={!!news}
			text={news?.text ?? ''}
			kind={news?.kind ?? 'check'}
			of={news?.of}
			action={news?.action}
		/>
		<Toast
			open={!!workoutStore.problem}
			text={problem}
			kind="warning"
			of={workoutStore.problem}
			action={workoutStore.actionError === 'actionFailed' ? retryAction : dismissAction}
		/>
	{/if}
	{#if SheetsComponent}
		<SheetsComponent
			bind:this={sheetsRef}
			onMove={handleMove}
			onRemove={handleRemove}
			onFinished={handleLeftWorkout}
			onDiscarded={handleLeftWorkout}
		/>
	{/if}
</Screen>

{#if !hidden && workoutStore.status === 'open' && workoutStore.workout}
	<Dock
		onFinish={(opener) => void openFinish(opener)}
		onRevealCurrent={revealCurrent}
		onFocusField={focusSetField}
	/>
{/if}
