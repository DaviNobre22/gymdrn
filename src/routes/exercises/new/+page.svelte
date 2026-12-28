<script lang="ts">
import type { CustomExercise, Unstamped } from '#lib/db/types.ts';
import { fromCustom } from '#lib/exercises/library.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import ExerciseForm from '#lib/ui/ExerciseForm.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const initialName = $derived(page.url.searchParams.get('name') ?? '');
const addToWorkout = $derived(page.url.searchParams.get('add') === '1');

async function handleSaved(record: Unstamped<CustomExercise>): Promise<void> {
	const exercise = fromCustom({ ...record, updatedAt: 0, deletedAt: null });
	const ok = await workoutStore.addExercise(exercise);
	if (ok) {
		await goto('/', { replaceState: true });
	} else {
		await goto(`/exercises/${encodeURIComponent(record.id)}`, { replaceState: true });
	}
}
</script>

<ExerciseForm
	title={i18n.messages.exercises.form.newTitle}
	backHref={addToWorkout ? '/workout/add' : '/exercises'}
	backLabel={addToWorkout ? i18n.messages.workout.addExerciseTitle : i18n.messages.exercises.back}
	initial={{
		name: initialName,
		kind: 'weight',
		equipment: '',
		primaryMuscle: '',
		secondaryMuscles: [],
		notes: '',
	}}
	onSaved={addToWorkout ? handleSaved : undefined}
/>
