<script lang="ts">
import { picks } from '#lib/exercises/picks.svelte.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { addToRoutine } from '#lib/routines/add.ts';
import DraftLoadFailed from '#lib/routines/DraftLoadFailed.svelte';
import { DRAFT_ID } from '#lib/routines/draft.ts';
import { RoutineEditor } from '#lib/routines/editor.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import ExerciseList from '#lib/ui/ExerciseList.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { goto, onNavigate } from '$app/navigation';
import { page } from '$app/state';

const w = $derived(i18n.messages.workout);
const r = $derived(i18n.messages.routines);
const routineId = $derived(page.params.id ?? '');
const isDraft = $derived(routineId === DRAFT_ID);

let editor = $state.raw<RoutineEditor | null>(null);
let selectError = $state('');
let selecting = false;

$effect(() => {
	const id = routineId;
	selectError = '';
	const instance = new RoutineEditor(id);
	editor = instance;
	void instance.load();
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
	if (isDraft && editor?.status === 'missing') {
		void goto('/workout', { replaceState: true });
	}
});

async function handleSelect(exercises: readonly Exercise[]): Promise<void> {
	const current = editor;
	if (!current || selecting) return;
	selecting = true;
	selectError = '';
	const failed = exercises.length > 1 ? i18n.exercises.addPickedFailed : w.addFailed;
	try {
		const result = await addToRoutine(current, exercises);
		if (result === 'saved') {
			await goto(`/routines/${encodeURIComponent(routineId)}`, { replaceState: true });
		} else if (result !== 'changed' || current.status !== 'missing') {
			selectError = failed;
		}
	} catch {
		selectError = failed;
	} finally {
		selecting = false;
	}
}
</script>

{#if !editor || editor.status === 'loading' || (isDraft && editor.status === 'missing')}
	<Screen
		title={w.addExerciseTitle}
		back={{
			href: `/routines/${encodeURIComponent(routineId)}`,
			label: isDraft ? r.newRoutine : r.title,
		}}
	>
		<Skeleton><div class="h-64 rounded-card bg-surface"></div></Skeleton>
	</Screen>
{:else if editor.status === 'failed'}
	<Screen
		title={w.addExerciseTitle}
		back={{
			href: `/routines/${encodeURIComponent(routineId)}`,
			label: isDraft ? r.newRoutine : r.title,
		}}
	>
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
	</Screen>
{:else if editor.status === 'missing'}
	<Screen title={w.addExerciseTitle} back={{ href: '/workout', label: w.back }}>
		<div class="flex flex-col items-start gap-4">
			<p class="text-base text-ink-2">{r.missing}</p>
			<Button variant="quiet" href="/workout">{i18n.messages.shell.notFound.home}</Button>
		</div>
	</Screen>
{:else}
	<ExerciseList
		title={w.addExerciseTitle}
		back={{
			href: `/routines/${encodeURIComponent(routineId)}`,
			label: editor.routine?.name || r.title,
		}}
		createQuery={`routine=${encodeURIComponent(routineId)}`}
		current={editor.routine?.exercises.map(({ exerciseId }) => exerciseId) ?? []}
		onSelect={handleSelect}
		{selectError}
	/>
{/if}
