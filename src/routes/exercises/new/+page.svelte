<script lang="ts">
import type { CustomExercise, Unstamped } from '#lib/db/types.ts';
import { fromCustom } from '#lib/exercises/library.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import DraftLoadFailed from '#lib/routines/DraftLoadFailed.svelte';
import { DRAFT_ID, readDraft } from '#lib/routines/draft.ts';
import { RoutineEditor } from '#lib/routines/editor.svelte.ts';
import { markRoutineAdded } from '#lib/routines/list-state.ts';
import ExerciseForm from '#lib/ui/ExerciseForm.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const initialName = $derived(page.url.searchParams.get('name') ?? '');
const addToWorkout = $derived(page.url.searchParams.get('add') === '1');
const routineId = $derived(page.url.searchParams.get('routine') ?? '');
const isDraft = $derived(routineId === DRAFT_ID);
const backHref = $derived(
	routineId
		? `/routines/${encodeURIComponent(routineId)}/add`
		: addToWorkout
			? '/workout/add'
			: '/exercises',
);
const backLabel = $derived(
	routineId || addToWorkout ? i18n.messages.workout.addExerciseTitle : i18n.messages.exercises.back,
);

let draftState = $state<'loading' | 'failed' | 'missing' | 'ready'>('loading');
let draftRequest = 0;

async function checkDraft(): Promise<void> {
	const request = ++draftRequest;
	draftState = 'loading';
	try {
		const draft = await readDraft();
		if (request !== draftRequest) return;
		if (!draft) {
			draftState = 'missing';
			await goto('/', { replaceState: true });
			return;
		}
		draftState = 'ready';
	} catch {
		if (request !== draftRequest) return;
		draftState = 'failed';
	}
}

$effect(() => {
	if (!isDraft) {
		draftRequest++;
		return;
	}
	void checkDraft();
	return () => {
		draftRequest++;
	};
});

async function handleWorkoutSaved(record: Unstamped<CustomExercise>): Promise<boolean> {
	const exercise = fromCustom({ ...record, updatedAt: 0, deletedAt: null });
	const ok = await workoutStore.addExercise(exercise);
	// With no workout left there is nothing to try again: that screen says what happened.
	const leave = ok || workoutStore.status === 'none';
	if (leave) await goto('/', { replaceState: true });
	return leave;
}

async function handleRoutineSaved(record: Unstamped<CustomExercise>): Promise<boolean> {
	const target = routineId;
	const editor = new RoutineEditor(target);
	await editor.load();
	if (editor.status === 'missing') {
		await goto(`/routines/${encodeURIComponent(target)}`, { replaceState: true });
		return true;
	}
	if (editor.status !== 'ready') return false;
	const result = await editor.addExercise(record.id, record.kind, []);
	if (result === 'saved') {
		markRoutineAdded(record.id);
		await goto(`/routines/${encodeURIComponent(target)}`, { replaceState: true });
		return true;
	}
	if (result === 'changed' && !editor.routine) {
		await goto(`/routines/${encodeURIComponent(target)}`, { replaceState: true });
		return true;
	}
	return false;
}
</script>

{#if isDraft && draftState !== 'ready'}
	<Screen title={i18n.messages.exercises.form.newTitle} back={{ href: backHref, label: backLabel }}>
		{#if draftState === 'failed'}
			<DraftLoadFailed onRetry={checkDraft} />
		{:else}
			<Skeleton class="flex flex-col gap-4">
				<div class="h-12 w-full rounded-control bg-fill"></div>
				<div class="h-12 w-full rounded-control bg-fill"></div>
			</Skeleton>
		{/if}
	</Screen>
{:else}
	<ExerciseForm
		title={i18n.messages.exercises.form.newTitle}
		{backHref}
		{backLabel}
		initial={{
			name: initialName,
			kind: 'weight',
			equipment: '',
			primaryMuscle: '',
			secondaryMuscles: [],
			notes: '',
		}}
		onSaved={routineId ? handleRoutineSaved : addToWorkout ? handleWorkoutSaved : undefined}
	/>
{/if}
