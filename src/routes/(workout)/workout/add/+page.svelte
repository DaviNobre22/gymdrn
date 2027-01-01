<script lang="ts">
import { onMount } from 'svelte';
import { picks } from '#lib/exercises/picks.svelte.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import ExerciseList from '#lib/ui/ExerciseList.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto, onNavigate } from '$app/navigation';

const w = $derived(i18n.messages.workout);

let selectError = $state('');
let selecting = false;

onMount(() => {
	void workoutStore.load();
});

// Making an exercise that is missing is part of picking. After the change of screen, so that
// the tab bar doesn't show in between.
onNavigate(({ to }) => {
	if (to?.url.pathname !== '/exercises/new') return () => picks.clear();
});

// What could not be added is no longer what is picked.
$effect(() => {
	picks.list;
	selectError = '';
});

$effect(() => {
	if (workoutStore.status === 'none') {
		void goto('/workout', { replaceState: true });
	}
});

async function handleSelect(exercises: readonly Exercise[]): Promise<void> {
	if (selecting) return;
	selecting = true;
	selectError = '';
	const ok = await workoutStore.addExercise(...exercises);
	selecting = false;
	if (ok) {
		await goto('/workout', { replaceState: true });
	} else {
		selectError = exercises.length > 1 ? i18n.exercises.addPickedFailed : w.addFailed;
	}
}
</script>

{#if workoutStore.status === 'failed'}
	<Screen title={w.addExerciseTitle} back={{ href: '/workout', label: w.back }}>
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-ink-2">{w.loadFailed}</p>
			<Button variant="quiet" onclick={() => workoutStore.load()}>
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
	</Screen>
{:else if workoutStore.status === 'open'}
	<ExerciseList
		title={w.addExerciseTitle}
		back={{ href: '/workout', label: w.back }}
		createQuery="add=1"
		current={workoutStore.workout?.exerciseIds ?? []}
		onSelect={handleSelect}
		{selectError}
	/>
{:else if workoutStore.status !== 'none'}
	<Screen title={w.addExerciseTitle} back={{ href: '/workout', label: w.back }}>
		<Skeleton><div class="h-64 rounded-card bg-surface"></div></Skeleton>
	</Screen>
{/if}
