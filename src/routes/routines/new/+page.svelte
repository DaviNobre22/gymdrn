<script lang="ts">
import { tick } from 'svelte';
import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import { OPEN, type RoutineExercise } from '#lib/db/types.ts';
import { loadExercises } from '#lib/exercises/library.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import DraftLoadFailed from '#lib/routines/DraftLoadFailed.svelte';
import { readDraft, startDraft } from '#lib/routines/draft.ts';
import { createRoutine } from '#lib/routines/editor.svelte.ts';
import { exercisesFrom, setCount } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const h = $derived(i18n.messages.history);
const r = $derived(i18n.messages.routines);

const fromId = $derived(page.url.searchParams.get('from') ?? '');
const origin = $derived(page.url.searchParams.get('origin') ?? '');
const back = $derived(
	origin === 'home'
		? { href: '/workout', label: i18n.messages.workout.back }
		: fromId
			? { href: `/history/${encodeURIComponent(fromId)}`, label: h.back }
			: undefined,
);

const routineId = newId();
const uid = $props.id();
const nameId = `${uid}-name`;

let sourceState = $state<'loading' | 'failed' | 'missing' | 'ready'>('loading');
let sourceExercises = $state.raw<RoutineExercise[]>([]);
let exercisesById = $state.raw<Record<string, Exercise> | null>(null);
let name = $state('');
let nameError = $state(false);
let saveError = $state(false);
let saving = $state(false);
let nameEl = $state<HTMLInputElement | undefined>(undefined);
let focusedOnce = false;
let loadRequest = 0;

async function loadSource(id: string): Promise<void> {
	const request = ++loadRequest;
	const isOld = () => request !== loadRequest;
	sourceState = 'loading';
	try {
		await (id ? loadWorkout(id, isOld) : loadDraft(isOld));
	} catch {
		if (isOld()) return;
		sourceExercises = [];
		sourceState = 'failed';
	}
}

async function loadDraft(isOld: () => boolean): Promise<void> {
	sourceExercises = [];
	const draft = await readDraft();
	if (isOld()) return;
	if (draft) await goto('/routines/draft', { replaceState: true });
	else sourceState = 'ready';
}

async function loadWorkout(id: string, isOld: () => boolean): Promise<void> {
	const db = await database();
	const workout = await db.get('workouts', id);
	if (isOld()) return;
	if (!workout || workout.finishedAt === OPEN) {
		sourceExercises = [];
		sourceState = 'missing';
		return;
	}
	const sets = await db.setsOf(id);
	if (isOld()) return;
	sourceExercises = exercisesFrom(workout.exerciseIds, sets);
	name = workout.name;
	sourceState = 'ready';
	if (sourceExercises.length > 0) {
		loadExercises()
			.then((list) => {
				if (isOld()) return;
				const map: Record<string, Exercise> = {};
				for (const item of list) map[item.id] = item;
				exercisesById = map;
			})
			.catch(() => {
				if (!isOld()) exercisesById ??= {};
			});
	}
}

$effect(() => {
	void loadSource(fromId);
	return () => {
		loadRequest++;
	};
});

$effect(() => {
	if (sourceState !== 'ready' || !nameEl || focusedOnce) return;
	focusedOnce = true;
	void tick().then(() => nameEl?.focus());
});

async function handleSubmit(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (saving) return;
	const trimmed = name.trim();
	if (!trimmed) {
		nameError = true;
		saveError = false;
		nameEl?.focus();
		return;
	}
	nameError = false;
	saveError = false;
	saving = true;
	try {
		if (!fromId) {
			await startDraft(trimmed);
			await goto('/routines/draft', { replaceState: true });
			return;
		}
		await createRoutine(routineId, trimmed, sourceExercises);
		await goto(`/routines/${encodeURIComponent(routineId)}`, { replaceState: true });
	} catch {
		saveError = true;
		saving = false;
	}
}

const facts = $derived(
	fromId ? `${h.exercises(sourceExercises.length)} · ${r.sets(setCount(sourceExercises))}` : '',
);
</script>

<Screen title={r.newRoutine} {back}>
	{#if sourceState === 'loading'}
		<Skeleton class="flex flex-col gap-4">
			<div class="h-12 w-full rounded-control bg-fill"></div>
			<div class="h-12 w-full rounded-control bg-fill"></div>
		</Skeleton>
	{:else if sourceState === 'failed'}
		{#if fromId}
			<div class="flex flex-col items-start gap-4">
				<p role="alert" class="text-base text-danger">{h.loadFailed}</p>
				<Button variant="quiet" onclick={() => loadSource(fromId)}>
					{i18n.messages.shell.failed.retry}
				</Button>
			</div>
		{:else}
			<DraftLoadFailed onRetry={() => loadSource(fromId)} />
		{/if}
	{:else if sourceState === 'missing'}
		<div class="flex flex-col items-start gap-4">
			<p class="text-base text-ink-2">{h.missing}</p>
			<Button variant="quiet" href="/history">{h.missingBack}</Button>
		</div>
	{:else}
		<form class="flex flex-col gap-6" onsubmit={handleSubmit} novalidate>
			{#if facts}
				<p class="-mt-4 text-base text-ink-2">{facts}</p>
			{/if}

			<div class="flex flex-col gap-2">
				<label for={nameId} class="text-sm font-semibold text-ink">{h.name}</label>
				<input
					bind:this={nameEl}
					id={nameId}
					type="text"
					bind:value={name}
					readonly={saving}
					aria-invalid={nameError ? 'true' : undefined}
					oninput={() => {
						saveError = false;
						if (nameError && name.trim()) nameError = false;
					}}
					class="field"
				>
			</div>

			{#if nameError}
				<p
					role="alert"
					class="rounded-control border border-danger px-4 py-3 text-base text-danger"
				>
					{r.nameMissing}
				</p>
			{:else if saveError}
				<p
					role="alert"
					class="rounded-control border border-danger px-4 py-3 text-base text-danger"
				>
					{h.failed}
				</p>
			{/if}

			{#if fromId && sourceExercises.length > 0}
				<ul class="divide-y divide-line overflow-hidden rounded-card bg-surface">
					{#each sourceExercises as item (item.exerciseId)}
						<li class="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
							{#if exercisesById}
								<span class="min-w-0 flex-1 text-base font-[560] text-ink wrap-anywhere">
									{exercisesById[item.exerciseId]?.[i18n.language] ??
										i18n.messages.workout.unknownExercise}
								</span>
							{:else}
								<span class="h-4 w-1/2 rounded-chip bg-fill" aria-hidden="true"></span>
							{/if}
							<span class="shrink-0 text-sm text-ink-2">{r.sets(item.sets.length)}</span>
						</li>
					{/each}
				</ul>
			{/if}

			{#if fromId}
				<Button type="submit" disabled={saving} class="w-full">{r.save}</Button>
			{:else}
				<div class="flex flex-col gap-2">
					<Button type="submit" disabled={saving} class="min-h-14 w-full text-lg">{r.next}</Button>
					<Button
						variant="quiet"
						disabled={saving}
						onclick={() => goto('/workout', { replaceState: true })}
						class="w-full"
					>
						{r.discard}
					</Button>
				</div>
			{/if}
		</form>
	{/if}
</Screen>
