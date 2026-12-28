<script lang="ts">
import type { Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import ExerciseList from '#lib/ui/ExerciseList.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto } from '$app/navigation';

let selectError = $state('');
let selecting = false;

async function handleSelect(exercise: Exercise): Promise<void> {
	if (selecting) return;
	selecting = true;
	selectError = '';
	const ok = await workoutStore.addExercise(exercise);
	selecting = false;
	if (ok) {
		await goto('/', { replaceState: true });
	} else {
		selectError = i18n.messages.workout.addFailed;
	}
}
</script>

<ExerciseList
	title={i18n.messages.workout.addExerciseTitle}
	back={{ href: '/', label: i18n.messages.workout.back }}
	addToWorkout
	onSelect={handleSelect}
	{selectError}
/>
