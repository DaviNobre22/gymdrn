<script lang="ts">
import { onMount, tick, untrack } from 'svelte';
import type { RoutineExercise, WorkoutSet } from '#lib/db/types.ts';
import { loadExercises } from '#lib/exercises/library.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { formatSet, formatValue } from '#lib/history/format.ts';
import SetEditSheet from '#lib/history/SetEditSheet.svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import AgentNote from '#lib/routines/AgentNote.svelte';
import { agentOf } from '#lib/routines/agent-undo.ts';
import DraftBar from '#lib/routines/DraftBar.svelte';
import DraftLoadFailed from '#lib/routines/DraftLoadFailed.svelte';
import { DRAFT_ID } from '#lib/routines/draft.ts';
import { type Result, RoutineEditor } from '#lib/routines/editor.svelte.ts';
import {
	markRoutineNotice,
	markRoutineStarted,
	takeRoutineAdded,
} from '#lib/routines/list-state.ts';
import RoutineOptionsSheet from '#lib/routines/RoutineOptionsSheet.svelte';
import { setCount } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { messageTimer } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto, preloadCode } from '$app/navigation';
import { page } from '$app/state';

const STARTING_DELAY_MS = 150;

const w = $derived(i18n.messages.workout);
const h = $derived(i18n.messages.history);
const r = $derived(i18n.messages.routines);
const routineId = $derived(page.params.id ?? '');
const isDraft = $derived(routineId === DRAFT_ID);

type RoutineSet = RoutineExercise['sets'][number];

type ProblemKind = 'changed' | 'failed' | 'startFailed';

let editor = $state.raw<RoutineEditor | null>(null);
let exercisesById = $state.raw<Record<string, Exercise> | null>(null);
let pageError = $state.raw<{ kind: ProblemKind } | null>(null);
let undoFailed = $state.raw<{ kind: 'undoFailed' } | null>(null);
let starting = $state(false);
let finishing = $state(false);
let discarding = false;
let showStarting = $state(false);
let startingTimer: ReturnType<typeof setTimeout> | null = null;

let undoVisible = $state(false);
let undoInfo = $state.raw<
	| { kind: 'set'; exerciseId: string; index: number }
	| { kind: 'exercise'; exerciseId: string }
	| null
>(null);
let undoBusy = false;
let agentUndone = $state(false);
let pendingReveal = $state<string | null>(null);
let generation = 0;

let optionsBtnEl = $state<HTMLElement | undefined>(undefined);
let undoBtnEl = $state<HTMLElement | undefined>(undefined);
let setSheet = $state<ReturnType<typeof SetEditSheet> | undefined>(undefined);
let routineOptionsSheet = $state<ReturnType<typeof RoutineOptionsSheet> | undefined>(undefined);
let exerciseOptionsSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let editingSet = $state.raw<{ exerciseId: string; index: number } | null>(null);
const editingSetCount = $derived(
	editingSet
		? (editor?.routine?.exercises.find((e) => e.exerciseId === editingSet?.exerciseId)?.sets
				.length ?? 1)
		: 1,
);
let optionsFor = $state.raw<{
	exerciseId: string;
	name: string;
	isFirst: boolean;
	isLast: boolean;
} | null>(null);

const sectionEls: Record<string, HTMLElement | undefined> = {};
const headingEls: Record<string, HTMLHeadingElement | undefined> = {};
const exOptionsBtnEls: Record<string, HTMLElement | undefined> = {};
const rowEls: Record<string, HTMLElement | undefined> = {};

const undoTimer = messageTimer(
	() => {
		undoVisible = false;
	},
	() => {
		editor?.dismissUndo();
	},
);

const agentTimer = messageTimer(() => {
	agentUndone = false;
});

function clearStartingTimer(): void {
	if (startingTimer !== null) {
		clearTimeout(startingTimer);
		startingTimer = null;
	}
}

function hideUndo(): void {
	undoTimer.stop();
	undoVisible = false;
}

function showUndo(
	info:
		| { kind: 'set'; exerciseId: string; index: number }
		| { kind: 'exercise'; exerciseId: string },
): void {
	undoInfo = info;
	agentUndone = false;
	undoVisible = true;
	undoTimer.start();
}

onMount(() => {
	if (!isDraft) void workoutStore.load();
});

$effect(() => {
	const id = routineId;
	const run = ++generation;
	undoTimer.stop();
	clearStartingTimer();
	undoVisible = false;
	undoInfo = null;
	agentTimer.stop();
	agentUndone = false;
	pageError = null;
	undoFailed = null;
	starting = false;
	finishing = false;
	discarding = false;
	showStarting = false;
	pendingReveal = takeRoutineAdded();
	untrack(() => {
		setSheet?.close();
		routineOptionsSheet?.close();
		exerciseOptionsSheet?.close();
	});

	const instance = new RoutineEditor(id);
	editor = instance;
	void instance.load();

	loadExercises()
		.then((list) => {
			if (run !== generation) return;
			const map: Record<string, Exercise> = {};
			for (const item of list) map[item.id] = item;
			exercisesById = map;
		})
		.catch(() => {
			if (run === generation) exercisesById ??= {};
		});

	return () => {
		generation++;
		undoTimer.stop();
		agentTimer.stop();
		clearStartingTimer();
	};
});

onMount(() => {
	// Its code reads the list too, so the next tap finds it ready.
	void preloadCode('/routines/[id]/add').catch(() => {});
});

$effect(() => {
	const target = pendingReveal;
	if (!target || editor?.status !== 'ready' || !exercisesById) return;
	pendingReveal = null;
	void tick().then(() => {
		headingEls[target]?.focus({ preventScroll: true });
		sectionEls[target]?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
	});
});

$effect(() => {
	if (isDraft && editor?.status === 'missing') {
		void goto('/workout', { replaceState: true });
	}
});

const agent = $derived(editor?.routine ? agentOf(editor.routine) : undefined);

const title = $derived(
	editor?.status === 'ready' && editor.routine?.name
		? editor.routine.name
		: isDraft
			? r.newRoutine
			: r.title,
);

function formatRoutineSet(set: RoutineSet): string {
	const lang = i18n.language;
	if (set.kind === 'time') return set.seconds === null ? r.likeLastTime : formatSet(set, lang);
	if (set.kind === 'reps') return set.reps === null ? r.likeLastTime : formatSet(set, lang);
	if (set.weight === null && set.reps === null) return r.likeLastTime;
	if (set.weight === null && set.reps !== null) return r.weightEmpty(set.reps);
	if (set.weight !== null && set.reps === null) {
		return r.repsEmpty(formatValue(set.weight, 'weight', lang));
	}
	return formatSet(set, lang);
}

function exerciseName(id: string): string {
	const found = exercisesById?.[id];
	return found ? found[i18n.language] : w.unknownExercise;
}

const exerciseGroups = $derived(
	(editor?.routine?.exercises ?? []).map((group, groupIndex, all) => {
		const name = exerciseName(group.exerciseId);
		return {
			exerciseId: group.exerciseId,
			headingId: `ex-${group.exerciseId}`,
			name,
			isFirst: groupIndex === 0,
			isLast: groupIndex === all.length - 1,
			sets: group.sets.map((set, index) => {
				const text = formatRoutineSet(set);
				return {
					set,
					index,
					text,
					key: `${group.exerciseId}:${index}`,
					label: h.editSet(index + 1, text),
				};
			}),
		};
	}),
);

const facts = $derived.by(() => {
	const current = editor?.routine;
	if (!current) return '';
	if (isDraft && current.exercises.length === 0) return r.newRoutine;
	const counts = `${h.exercises(current.exercises.length)} · ${r.sets(setCount(current.exercises))}`;
	return isDraft ? `${r.newRoutine} · ${counts}` : counts;
});

const undoText = $derived.by(() => {
	if (!undoInfo) return '';
	if (undoInfo.kind === 'set') return w.removedSet;
	return w.removedExercise(exerciseName(undoInfo.exerciseId));
});

const shownProblem = $derived(pageError ?? (editor?.canUndo ? undoFailed : null));

const problemText = $derived(
	shownProblem
		? {
				changed: r.changed,
				failed: h.failed,
				undoFailed: w.undoFailed,
				startFailed: w.startFailed,
			}[shownProblem.kind]
		: '',
);

function clearProblem(): void {
	const retryUndo = !!undoFailed;
	pageError = null;
	undoFailed = null;
	if (retryUndo && undoInfo && editor?.canUndo && !undoBusy) showUndo({ ...undoInfo });
}

function changedProblem(): void {
	hideUndo();
	undoInfo = null;
	undoFailed = null;
	pageError = { kind: 'changed' };
}

function openSetSheet(
	exerciseId: string,
	index: number,
	set: RoutineSet,
	name: string,
	opener?: HTMLElement | null,
): void {
	editingSet = { exerciseId, index };
	setSheet?.open(
		{
			id: `${exerciseId}:${index}`,
			kind: set.kind,
			weight: set.weight,
			reps: set.reps,
			seconds: set.seconds,
		},
		index + 1,
		name,
		opener,
	);
}

async function handleSaveSet(
	_setId: string,
	numbers: Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>,
): Promise<Result> {
	const current = editor;
	const target = editingSet;
	const run = generation;
	if (!current || !target) return 'failed';
	const result = await current.setNumbers(target.exerciseId, target.index, numbers);
	if (run !== generation) return result;
	if (result === 'saved') clearProblem();
	else if (result === 'changed') changedProblem();
	return result;
}

async function handleSaveAllSets(
	numbers: Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>,
): Promise<Result> {
	const current = editor;
	const target = editingSet;
	const run = generation;
	if (!current || !target) return 'failed';
	const result = await current.setAllNumbers(target.exerciseId, numbers);
	if (run !== generation) return result;
	if (result === 'saved') clearProblem();
	else if (result === 'changed') changedProblem();
	return result;
}

async function handleRemoveSetFromSheet(): Promise<Result> {
	const current = editor;
	const target = editingSet;
	const run = generation;
	if (!current || !target) return 'failed';
	const result = await current.removeSet(target.exerciseId, target.index);
	if (run !== generation) return result;
	if (result === 'saved') {
		pageError = null;
		undoFailed = null;
		showUndo({ kind: 'set', exerciseId: target.exerciseId, index: target.index });
	} else if (result === 'changed') changedProblem();
	return result;
}

async function handleSetSheetDone(action: 'save' | 'remove', result: Result): Promise<void> {
	const target = editingSet;
	if (result !== 'saved' || !target) return;
	await tick();
	if (action === 'save') rowEls[`${target.exerciseId}:${target.index}`]?.focus();
	else undoBtnEl?.focus();
}

async function handleAddSet(exerciseId: string): Promise<void> {
	const current = editor;
	const run = generation;
	if (!current) return;
	const result = await current.addSet(exerciseId);
	if (run !== generation) return;
	if (result === 'saved') {
		hideUndo();
		clearProblem();
	} else if (result === 'changed') changedProblem();
	else pageError = { kind: 'failed' };
}

function openExerciseOptions(
	group: { exerciseId: string; name: string; isFirst: boolean; isLast: boolean },
	opener?: HTMLElement | null,
): void {
	optionsFor = group;
	exerciseOptionsSheet?.open(opener);
}

async function handleMoveExercise(by: -1 | 1): Promise<void> {
	const current = editor;
	const target = optionsFor;
	const run = generation;
	if (!current || !target) return;
	exerciseOptionsSheet?.close();
	const result = await current.moveExercise(target.exerciseId, by);
	if (run !== generation) return;
	if (result === 'saved') {
		hideUndo();
		clearProblem();
		await tick();
		const btn = exOptionsBtnEls[target.exerciseId];
		btn?.focus({ preventScroll: true });
		btn?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
	} else if (result === 'changed') changedProblem();
	else pageError = { kind: 'failed' };
}

async function handleRemoveExercise(): Promise<void> {
	const current = editor;
	const target = optionsFor;
	const run = generation;
	if (!current || !target) return;
	exerciseOptionsSheet?.close();
	const result = await current.removeExercise(target.exerciseId);
	if (run !== generation) return;
	if (result === 'saved') {
		pageError = null;
		undoFailed = null;
		showUndo({ kind: 'exercise', exerciseId: target.exerciseId });
		await tick();
		undoBtnEl?.focus();
	} else if (result === 'changed') changedProblem();
	else pageError = { kind: 'failed' };
}

async function handleUndo(): Promise<void> {
	const current = editor;
	const info = undoInfo;
	const run = generation;
	if (!current || !info || !current.canUndo || undoBusy) return;
	undoBusy = true;
	undoTimer.stop();
	const result = await current.undo();
	undoBusy = false;
	if (run !== generation) return;
	if (result === 'saved') {
		pageError = null;
		undoFailed = null;
		hideUndo();
		undoInfo = null;
		await tick();
		if (info.kind === 'exercise') {
			exOptionsBtnEls[info.exerciseId]?.focus();
		} else {
			rowEls[`${info.exerciseId}:${info.index}`]?.focus();
		}
	} else if (result === 'changed') changedProblem();
	else {
		// One message: close Undo and offer Try again with no time limit.
		hideUndo();
		pageError = null;
		undoFailed = { kind: 'undoFailed' };
	}
}

async function handleUndoAgent(): Promise<void> {
	const current = editor;
	const run = generation;
	if (!current || undoBusy) return;
	undoBusy = true;
	const result = await current.undoAgent();
	undoBusy = false;
	if (run !== generation) return;
	if (result === 'changed') changedProblem();
	else if (result === 'failed') pageError = { kind: 'failed' };
	else if (current.status === 'deleted') {
		undoTimer.stop();
		markRoutineNotice('deleted');
		await goto('/workout', { replaceState: true });
	} else {
		hideUndo();
		clearProblem();
		agentUndone = true;
		agentTimer.start();
		await tick();
		// The button pressed is gone.
		optionsBtnEl?.focus({ preventScroll: true });
	}
}

async function handleRename(name: string): Promise<Result> {
	const current = editor;
	const run = generation;
	if (!current) return 'failed';
	const result = await current.rename(name);
	if (run !== generation) return result;
	if (result === 'saved') {
		hideUndo();
		clearProblem();
	} else if (result === 'changed') changedProblem();
	return result;
}

async function handleOptionsDone(action: 'rename' | 'delete', result: Result): Promise<void> {
	if (action === 'rename' && result === 'saved') {
		await tick();
		optionsBtnEl?.focus();
	}
}

async function handleDelete(): Promise<Result> {
	const current = editor;
	const run = generation;
	if (!current) return 'failed';
	const result = await current.remove();
	if (run !== generation) return result;
	if (result === 'saved') {
		undoTimer.stop();
		markRoutineNotice('deleted');
		await goto('/workout', { replaceState: true });
	} else if (result === 'changed') changedProblem();
	return result;
}

async function handleSaveDraft(): Promise<void> {
	const current = editor;
	const run = generation;
	if (!current || finishing || discarding || !current.routine?.exercises.length) return;
	finishing = true;
	pageError = null;
	const result = await current.finish();
	if (run !== generation) return;
	if (result === 'saved') {
		undoTimer.stop();
		markRoutineNotice('saved');
		await goto('/workout', { replaceState: true });
	} else if (result === 'changed') {
		finishing = false;
		hideUndo();
		if (current.status !== 'missing') changedProblem();
	} else {
		finishing = false;
		pageError = { kind: 'failed' };
	}
}

async function handleDiscardDraft(): Promise<Result> {
	const current = editor;
	const run = generation;
	if (!current || finishing || discarding) return 'failed';
	discarding = true;
	const result = await current.remove();
	discarding = false;
	if (run !== generation) return result;
	if (result === 'saved') {
		undoTimer.stop();
		await goto('/workout', { replaceState: true });
	} else if (result === 'changed') {
		hideUndo();
		if (current.status !== 'missing') changedProblem();
	}
	return result;
}

async function handleStart(): Promise<void> {
	const current = editor?.routine;
	if (!current || starting) return;
	starting = true;
	if (pageError?.kind === 'startFailed') pageError = null;
	showStarting = false;
	clearStartingTimer();
	startingTimer = setTimeout(() => {
		showStarting = true;
	}, STARTING_DELAY_MS);
	const ok = await workoutStore.start(current.id);
	clearStartingTimer();
	showStarting = false;
	// Saved but not read back: that screen says so and can try again.
	if (ok || workoutStore.status === 'failed') {
		if (ok) markRoutineStarted();
		await goto('/workout');
	} else {
		starting = false;
		if (workoutStore.actionError === 'startFailed') pageError = { kind: 'startFailed' };
		workoutStore.dismissProblem();
	}
}
</script>

{#snippet undoAction()}
	<Button variant="quiet" bind:element={undoBtnEl} onclick={handleUndo}>{w.undo}</Button>
{/snippet}

{#snippet retryAction()}
	<Button variant="quiet" onclick={handleUndo}>{w.dock.retry}</Button>
{/snippet}

{#snippet dismissAction()}
	<Button variant="quiet" class="dismiss" onclick={() => (pageError = null)}>{w.dismiss}</Button>
{/snippet}

<Screen {title} back={isDraft ? undefined : { href: '/workout', label: w.back }}>
	{#snippet action()}
		{#if editor?.status === 'ready' && exercisesById}
			<Button
				variant="quiet"
				icon
				bind:element={optionsBtnEl}
				aria-label={r.options}
				onclick={() => routineOptionsSheet?.open(editor?.routine?.name ?? '', optionsBtnEl)}
			>
				<Icon name="more" />
			</Button>
		{/if}
	{/snippet}

	{#if !editor ||
		editor.status === 'loading' ||
		(editor.status === 'ready' && !exercisesById) ||
		(isDraft && editor.status === 'missing')}
		<Skeleton>
			<div class="-mt-4 mb-6 h-4 w-1/2 rounded-chip bg-fill"></div>
			<div class="mb-6 h-14 w-full rounded-control bg-fill"></div>
			<div class="mb-3 h-6 w-2/5 rounded-chip bg-fill"></div>
			<div class="overflow-hidden rounded-card bg-surface">
				{#each Array.from({ length: 3 }).keys() as index (index)}
					<div class="flex h-12 items-center px-4">
						<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
					</div>
				{/each}
			</div>
		</Skeleton>
	{:else if editor.status === 'failed'}
		{#if isDraft}
			<DraftLoadFailed onRetry={() => editor?.load()} />
		{:else}
			<div class="flex flex-col items-start gap-4">
				<p role="alert" class="text-base text-danger">{r.loadFailed}</p>
				<Button variant="quiet" onclick={() => editor?.load()}>
					{i18n.messages.shell.failed.retry}
				</Button>
			</div>
		{/if}
	{:else if editor.status === 'missing'}
		<div class="flex flex-col items-start gap-4">
			<p class="text-base text-ink-2">{r.missing}</p>
			<Button variant="quiet" href="/workout">{i18n.messages.shell.notFound.home}</Button>
		</div>
	{:else if editor.status === 'ready' && editor.routine}
		<div class="flex flex-col gap-6">
			<p class="-mt-5 text-base text-ink-2">{facts}</p>

			{#if agent}
				<AgentNote
					{agent}
					name={editor.routine.name}
					onUndo={handleUndoAgent}
					class="-my-2 rounded-card bg-surface py-2 pr-2 pl-4"
				/>
			{/if}

			{#if !isDraft && exerciseGroups.length > 0 && workoutStore.status === 'none'}
				<Button
					aria-disabled={starting || undefined}
					onclick={handleStart}
					class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
				>
					{showStarting ? r.starting : r.start(editor.routine.name)}
				</Button>
			{:else if !isDraft && (workoutStore.status === 'open' || workoutStore.status === 'failed')}
				<Button variant="quiet" href="/workout" class="w-full">{r.workoutOpen}</Button>
			{/if}

			{#if exerciseGroups.length === 0}
				<p class="text-base text-ink-2">{w.empty}</p>
				<Button href={`/routines/${encodeURIComponent(routineId)}/add`} class="w-full">
					<Icon name="plus" />
					{w.addExercise}
				</Button>
			{:else}
				<div class="flex flex-col gap-8">
					{#each exerciseGroups as group (group.exerciseId)}
						<section
							bind:this={
								() => sectionEls[group.exerciseId],
								(el) => {
									sectionEls[group.exerciseId] = el;
								}
							}
							aria-labelledby={group.headingId}
							class="flex flex-col gap-2"
						>
							<div class="flex min-h-12 items-start justify-between gap-2">
								<h2
									bind:this={
										() => headingEls[group.exerciseId],
										(el) => {
											headingEls[group.exerciseId] = el;
										}
									}
									id={group.headingId}
									tabindex="-1"
									class="min-w-0 flex-1 self-center text-xl leading-snug font-bold tracking-tight text-ink wrap-anywhere focus:outline-none"
								>
									{group.name}
								</h2>
								<Button
									variant="quiet"
									icon
									bind:element={
										() => exOptionsBtnEls[group.exerciseId],
										(el) => {
											exOptionsBtnEls[group.exerciseId] = el;
										}
									}
									aria-label={w.exerciseOptions(group.name)}
									aria-haspopup="dialog"
									onclick={() => openExerciseOptions(group, exOptionsBtnEls[group.exerciseId])}
								>
									<Icon name="more" />
								</Button>
							</div>

							<div class="overflow-hidden rounded-card bg-surface">
								{#each group.sets as item (item.index)}
									<button
										bind:this={
											() => rowEls[item.key],
											(el) => {
												rowEls[item.key] = el;
											}
										}
										type="button"
										aria-label={item.label}
										onclick={() =>
											openSetSheet(
												group.exerciseId,
												item.index,
												item.set,
												group.name,
												rowEls[item.key],
											)}
										class={[
											'set-row pressable flex min-h-12 w-full items-center gap-4 px-4 py-2 text-left text-base',
											item.index > 0 && 'divided',
										]}
									>
										<span class="w-5 shrink-0 text-right text-sm font-medium text-ink-2">
											{item.index + 1}
										</span>
										<span class="min-w-0 flex-1 font-[560] text-ink wrap-anywhere">
											{item.text}
										</span>
										<Icon name="edit" class="size-5 shrink-0 text-ink-2" />
									</button>
								{/each}
							</div>

							<Button
								variant="quiet"
								onclick={() => handleAddSet(group.exerciseId)}
								class="mt-2 w-full"
							>
								<Icon name="plus" />
								{w.addSet}
							</Button>
						</section>
					{/each}
				</div>

				<Button
					variant="quiet"
					href={`/routines/${encodeURIComponent(routineId)}/add`}
					class="w-full"
				>
					<Icon name="plus" />
					{w.addExercise}
				</Button>
			{/if}
		</div>
	{/if}

	<Toast
		open={agentUndone ? !shownProblem : Boolean(undoVisible && editor?.canUndo)}
		text={agentUndone ? r.agentUndone : undoText}
		kind={agentUndone ? 'check' : 'trash'}
		of={agentUndone || undoInfo}
		action={agentUndone ? undefined : undoAction}
	/>
	<Toast
		open={!!shownProblem}
		text={problemText}
		kind="warning"
		of={shownProblem}
		action={shownProblem?.kind === 'undoFailed' ? retryAction : dismissAction}
	/>

	<SetEditSheet
		bind:this={setSheet}
		allowEmpty
		setCount={editingSetCount}
		onSave={handleSaveSet}
		onSaveAll={handleSaveAllSets}
		onRemove={handleRemoveSetFromSheet}
		onDone={handleSetSheetDone}
	/>
	<RoutineOptionsSheet
		bind:this={routineOptionsSheet}
		onRename={handleRename}
		onDelete={isDraft ? undefined : handleDelete}
		onDone={handleOptionsDone}
	/>
	<Sheet bind:this={exerciseOptionsSheet} title={optionsFor?.name ?? ''}>
		<div class="flex flex-col divide-y divide-line overflow-hidden rounded-control bg-fill">
			<Button variant="row" disabled={optionsFor?.isFirst} onclick={() => handleMoveExercise(-1)}>
				<Icon name="arrow-up" />
				{w.moveUp}
			</Button>
			<Button variant="row" disabled={optionsFor?.isLast} onclick={() => handleMoveExercise(1)}>
				<Icon name="arrow-down" />
				{w.moveDown}
			</Button>
			{#if optionsFor}
				<Button
					variant="row"
					href={`/exercises/${encodeURIComponent(optionsFor.exerciseId)}`}
					onclick={() => exerciseOptionsSheet?.close()}
				>
					<Icon name="exercises" />
					{r.exerciseDetails}
				</Button>
			{/if}
			<Button variant="danger-row" onclick={handleRemoveExercise}>
				<Icon name="trash" />
				{w.removeExercise}
			</Button>
		</div>
	</Sheet>
</Screen>

{#if isDraft && editor?.status === 'ready' && editor.routine}
	<DraftBar
		empty={exerciseGroups.length === 0}
		saving={finishing}
		onSave={handleSaveDraft}
		onDiscard={handleDiscardDraft}
	/>
{/if}

<style>
.set-row {
	position: relative;
}

.set-row.divided::before {
	position: absolute;
	inset: 0 0 auto 3.25rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}

.set-row:active {
	background-color: var(--color-fill);
}

.set-row:focus-visible {
	outline-offset: -2px;
}

@media (hover: hover) and (pointer: fine) {
	.set-row:hover {
		background-color: var(--color-fill);
	}
}
</style>
