<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import ExerciseForm from '#lib/ui/ExerciseForm.svelte';
import { page } from '$app/state';

const initialName = $derived(page.url.searchParams.get('name') ?? '');
</script>

<ExerciseForm
	title={i18n.messages.exercises.form.newTitle}
	backHref="/exercises"
	backLabel={i18n.messages.exercises.back}
	initial={{
		name: initialName,
		kind: 'weight',
		equipment: '',
		primaryMuscle: '',
		secondaryMuscles: [],
		notes: '',
	}}
/>
