<script lang="ts">
import { type ListState, peekListState, saveListState } from '#lib/exercises/list-state.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import ExerciseList from '#lib/ui/ExerciseList.svelte';
import { afterNavigate, beforeNavigate } from '$app/navigation';
import { navigating } from '$app/state';
import type { Snapshot } from './$types';

const remembered = navigating.from?.url.pathname.startsWith('/exercises/') ? peekListState() : null;
let listRef = $state<ReturnType<typeof ExerciseList> | undefined>(undefined);

function captureState(): ListState {
	return listRef?.captureState() ?? { query: '', group: '', equipment: '', scrollY: 0 };
}

function applyState(state: ListState): void {
	listRef?.applyState(state);
}

export const snapshot: Snapshot<ListState> = {
	capture: captureState,
	restore: applyState,
};

beforeNavigate(({ to }) => {
	saveListState(to?.url.pathname.startsWith('/exercises/') ? captureState() : null);
});

afterNavigate(({ from, type }) => {
	if (type === 'link' && !from?.url.pathname.startsWith('/exercises/')) {
		saveListState(null);
	}
});
</script>

<ExerciseList
	bind:this={listRef}
	title={i18n.messages.shell.tabs.exercises}
	back={{ href: '/workout', label: i18n.messages.shell.tabs.workout }}
	initial={remembered}
/>
