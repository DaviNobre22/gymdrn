<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import ExerciseForm from '#lib/ui/ExerciseForm.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const exercise = $derived(data.exercise);
</script>

<ExerciseForm
	title={i18n.messages.exercises.form.editTitle}
	backHref={`/exercises/${encodeURIComponent(exercise.id)}`}
	backLabel={exercise.name}
	initial={{
		id: exercise.id,
		name: exercise.name,
		kind: exercise.kind,
		equipment: exercise.equipment ?? '',
		primaryMuscle: exercise.primaryMuscles[0] ?? '',
		secondaryMuscles: exercise.secondaryMuscles,
		notes: exercise.notes,
	}}
/>
