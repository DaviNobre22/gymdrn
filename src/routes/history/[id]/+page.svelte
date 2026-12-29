<script lang="ts">
import { tick, untrack } from 'svelte';
import type { WorkoutSet } from '#lib/db/types.ts';
import { loadExercises } from '#lib/exercises/library.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { formatDate, formatDuration, formatSet } from '#lib/history/format.ts';
import { markWorkoutDeleted } from '#lib/history/list-state.ts';
import { PastWorkout, type Result } from '#lib/history/past-workout.svelte.ts';
import SetEditSheet from '#lib/history/SetEditSheet.svelte';
import WorkoutOptionsSheet from '#lib/history/WorkoutOptionsSheet.svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { LEAVE_MS } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const UNDO_MS = 8000;

const h = $derived(i18n.messages.history);
const w = $derived(i18n.messages.workout);
const workoutId = $derived(page.params.id ?? '');

let past = $state.raw<PastWorkout | null>(null);
// Until the names are there the workout waits: "Unknown exercise" must not flash by.
let exercisesById = $state.raw<Record<string, Exercise> | null>(null);
let pageError = $state<'changed' | 'failed' | null>(null);
let undoVisible = $state(false);
let undoTimer: ReturnType<typeof setTimeout> | null = null;
let undoSetId: string | null = null;
let undoBusy = false;
let generation = 0;

let optionsBtnEl = $state<HTMLElement | undefined>(undefined);
let undoBtnEl = $state<HTMLElement | undefined>(undefined);
let setSheet = $state<ReturnType<typeof SetEditSheet> | undefined>(undefined);
let optionsSheet = $state<ReturnType<typeof WorkoutOptionsSheet> | undefined>(undefined);
const rowEls: Record<string, HTMLElement | undefined> = {};

function clearUndoTimer(): void {
	if (undoTimer !== null) {
		clearTimeout(undoTimer);
		undoTimer = null;
	}
}

function hideUndo(): void {
	clearUndoTimer();
	undoVisible = false;
}

function showUndo(setId: string): void {
	clearUndoTimer();
	undoSetId = setId;
	undoVisible = true;
	undoTimer = setTimeout(() => {
		undoVisible = false;
		undoTimer = setTimeout(() => {
			undoTimer = null;
			past?.dismissUndo();
		}, LEAVE_MS);
	}, UNDO_MS);
}

$effect(() => {
	const id = workoutId;
	const run = ++generation;
	clearUndoTimer();
	undoVisible = false;
	undoSetId = null;
	pageError = null;
	untrack(() => {
		setSheet?.close();
		optionsSheet?.close();
	});

	const instance = new PastWorkout(id);
	past = instance;
	void instance.load();

	loadExercises()
		.then((list) => {
			if (run !== generation) return;
			const map: Record<string, Exercise> = {};
			for (const item of list) map[item.id] = item;
			exercisesById = map;
		})
		.catch(() => {
			// The sets can still be seen and corrected without their names.
			if (run === generation) exercisesById ??= {};
		});

	return () => {
		generation++;
		clearUndoTimer();
	};
});

const title = $derived(
	past?.status === 'ready' && past.workout?.name ? past.workout.name : h.unnamed,
);

const exerciseGroups = $derived(
	(past?.exercises ?? []).map((group) => {
		const found = exercisesById?.[group.exerciseId];
		const name = found ? found[i18n.language] : w.unknownExercise;
		return {
			exerciseId: group.exerciseId,
			headingId: `ex-${group.exerciseId}`,
			known: Boolean(found),
			name,
			sets: group.sets.map((set, index) => {
				const text = formatSet(set, i18n.language);
				return {
					set,
					index,
					text,
					label: h.editSet(index + 1, text),
				};
			}),
		};
	}),
);

function metaLine(): string {
	const current = past?.workout;
	if (!current) return '';
	return `${formatDate(current.finishedAt, i18n.language)} · ${formatDuration(current.finishedAt - current.startedAt)}`;
}

async function handleSaveSet(
	setId: string,
	numbers: Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>,
): Promise<Result> {
	const current = past;
	const run = generation;
	if (!current) return 'failed';
	const result = await current.correct(setId, numbers);
	if (run !== generation) return result;
	if (result === 'saved') clearProblem();
	else if (result === 'changed') {
		hideUndo();
		pageError = 'changed';
	}
	return result;
}

async function handleRemoveSet(setId: string): Promise<Result> {
	const current = past;
	const run = generation;
	if (!current) return 'failed';
	const result = await current.removeSet(setId);
	if (run !== generation) return result;
	if (result === 'saved') {
		pageError = null;
		showUndo(setId);
	} else if (result === 'changed') {
		hideUndo();
		pageError = 'changed';
	}
	return result;
}

async function handleSetSheetDone(
	action: 'save' | 'remove',
	result: Result,
	setId: string,
): Promise<void> {
	if (result !== 'saved') return;
	await tick();
	if (action === 'save') rowEls[setId]?.focus();
	else undoBtnEl?.focus();
}

async function handleUndo(): Promise<void> {
	const current = past;
	const run = generation;
	if (!current?.canUndo || undoBusy) return;
	undoBusy = true;
	// It must not go away while it is being used.
	clearUndoTimer();
	undoVisible = true;
	const result = await current.undo();
	undoBusy = false;
	if (run !== generation) return;
	if (result === 'saved') {
		pageError = null;
		const focusId = undoSetId;
		hideUndo();
		undoSetId = null;
		await tick();
		if (focusId) rowEls[focusId]?.focus();
	} else if (result === 'changed') {
		hideUndo();
		pageError = 'changed';
	} else {
		// No timer from here: "nothing was lost" must stay true for as long as it is on screen.
		pageError = 'failed';
	}
}

/** Another change was saved. An Undo that had failed goes back to its usual time. */
function clearProblem(): void {
	pageError = null;
	if (undoVisible && undoSetId && !undoTimer && !undoBusy) showUndo(undoSetId);
}

/** Putting away a failed Undo is giving up on it. */
function dismissProblem(): void {
	// It is being tried again: if that fails too, there must be something left to try.
	if (undoBusy) return;
	if (pageError === 'failed') {
		hideUndo();
		past?.dismissUndo();
	}
	pageError = null;
}

async function handleRename(name: string): Promise<Result> {
	const current = past;
	const run = generation;
	if (!current) return 'failed';
	const result = await current.rename(name);
	if (run !== generation) return result;
	if (result === 'saved') clearProblem();
	else if (result === 'changed') {
		hideUndo();
		pageError = 'changed';
	}
	return result;
}

async function handleOptionsDone(action: 'rename' | 'delete', result: Result): Promise<void> {
	if (action === 'rename' && result === 'saved') {
		await tick();
		optionsBtnEl?.focus();
	}
}

async function handleDelete(): Promise<Result> {
	const current = past;
	const run = generation;
	if (!current) return 'failed';
	const result = await current.remove();
	if (run !== generation) return result;
	if (result === 'saved') {
		clearUndoTimer();
		markWorkoutDeleted();
		await goto('/history', { replaceState: true });
	} else if (result === 'changed') {
		hideUndo();
		pageError = 'changed';
	}
	return result;
}
</script>

<Screen {title} back={{ href: '/history', label: h.back }}>
	{#snippet action()}
		{#if past?.status === 'ready' && exercisesById}
			<Button
				variant="quiet"
				icon
				bind:element={optionsBtnEl}
				aria-label={h.options}
				onclick={() => optionsSheet?.open(past?.workout?.name ?? '', optionsBtnEl)}
			>
				<Icon name="more" />
			</Button>
		{/if}
	{/snippet}

	{#if !past || past.status === 'loading' || (past.status === 'ready' && !exercisesById)}
		<Skeleton>
			<div class="-mt-4 mb-6 h-4 w-1/2 rounded-chip bg-fill"></div>
			<div class="mb-3 h-6 w-2/5 rounded-chip bg-fill"></div>
			<div class="overflow-hidden rounded-card bg-surface">
				{#each Array.from({ length: 3 }).keys() as index (index)}
					<div class="flex h-12 items-center px-4">
						<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
					</div>
				{/each}
			</div>
		</Skeleton>
	{:else if past.status === 'failed'}
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-ink-2">{h.loadFailed}</p>
			<Button variant="quiet" onclick={() => past?.load()}>
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
	{:else if past.status === 'missing'}
		<div class="flex flex-col items-start gap-4">
			<p class="text-base text-ink-2">{h.missing}</p>
			<Button variant="quiet" href="/history">{h.missingBack}</Button>
		</div>
	{:else if past.status === 'ready'}
		<div class="flex flex-col gap-6">
			<p class="-mt-5 text-base text-ink-2">{metaLine()}</p>

			{#if pageError}
				<div
					class="sticky top-[calc(env(safe-area-inset-top)+0.5rem)] z-10 flex items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4"
				>
					<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">
						{pageError === 'changed' ? h.changed : h.failed}
					</p>
					<Button variant="plain" onclick={dismissProblem} class="shrink-0">{w.dismiss}</Button>
				</div>
			{/if}

			{#if exerciseGroups.length === 0}
				<p class="text-base text-ink-2">{h.noSets}</p>
			{:else}
				<div class="flex flex-col gap-8">
					{#each exerciseGroups as group (group.exerciseId)}
						<section aria-labelledby={group.headingId} class="flex flex-col gap-2">
							<h2 id={group.headingId} class="text-xl font-bold tracking-tight text-ink">
								{#if group.known}
									<a
										href={`/exercises/${encodeURIComponent(group.exerciseId)}/progress?workout=${encodeURIComponent(workoutId)}`}
										class="inline-flex min-h-12 items-center gap-1 rounded-control pr-2 text-ink underline-offset-4 hover:underline"
									>
										<span class="wrap-anywhere">{group.name}</span>
										<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
									</a>
								{:else}
									<span class="inline-flex min-h-12 items-center wrap-anywhere">{group.name}</span>
								{/if}
							</h2>

							<div class="overflow-hidden rounded-card bg-surface">
								{#each group.sets as item (item.set.id)}
									<button
										bind:this={rowEls[item.set.id]}
										type="button"
										aria-label={item.label}
										onclick={() =>
											setSheet?.open(item.set, item.index + 1, group.name, rowEls[item.set.id])}
										class={[
											'set-row pressable flex min-h-12 w-full items-center gap-4 px-4 py-2 text-left text-base',
											item.index > 0 && 'divided',
										]}
									>
										<span class="w-5 shrink-0 text-right text-sm font-medium text-ink-2">
											{item.index + 1}
										</span>
										<span class="min-w-0 flex-1 font-[560] text-ink wrap-anywhere"
											>{item.text}</span
										>
										<Icon name="edit" class="size-5 shrink-0 text-ink-2" />
									</button>
								{/each}
							</div>
						</section>
					{/each}
				</div>
			{/if}
		</div>
	{/if}

	<Toast open={Boolean(undoVisible && past?.canUndo)} text={w.removedSet}>
		{#snippet action()}
			<Button
				variant="plain"
				bind:element={undoBtnEl}
				onclick={handleUndo}
				class="shrink-0 rounded-[20px]!"
			>
				{w.undo}
			</Button>
		{/snippet}
	</Toast>

	<SetEditSheet
		bind:this={setSheet}
		onSave={handleSaveSet}
		onRemove={handleRemoveSet}
		onDone={handleSetSheetDone}
	/>
	<WorkoutOptionsSheet
		bind:this={optionsSheet}
		onRename={handleRename}
		onDelete={handleDelete}
		onSaveAsRoutine={exerciseGroups.length > 0
			? () => void goto(`/routines/new?from=${encodeURIComponent(workoutId)}`)
			: undefined}
		onDone={handleOptionsDone}
	/>
</Screen>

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
