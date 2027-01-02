<script lang="ts">
import { tick } from 'svelte';
import { database } from '#lib/db/index.ts';
import type { Workout } from '#lib/db/types.ts';
import { formatDate, formatDuration } from '#lib/history/format.ts';
import {
	peekHistoryScroll,
	saveHistoryScroll,
	takeWorkoutDeleted,
} from '#lib/history/list-state.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import { messageTimer } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';
import VirtualList from '#lib/ui/VirtualList.svelte';
import '#lib/ui/exercise-row.css';
import { afterNavigate, beforeNavigate } from '$app/navigation';
import { navigating } from '$app/state';
import type { Snapshot } from './$types';

const ROW_HEIGHT = 64;

const h = $derived(i18n.messages.history);

let workouts = $state.raw<Workout[]>([]);
let status = $state<'loading' | 'failed' | 'ready'>('loading');
let deletedNotice = $state(takeWorkoutDeleted());
let pendingScrollY: number | null = navigating.from?.url.pathname.startsWith('/history/')
	? peekHistoryScroll()
	: null;
let loadRequest = 0;
let lastReceived = sync.received;

export const snapshot: Snapshot<number> = {
	capture: () => window.scrollY,
	restore: (scrollY) => {
		pendingScrollY = scrollY;
	},
};

beforeNavigate(({ to }) => {
	saveHistoryScroll(to?.url.pathname.startsWith('/history/') ? window.scrollY : null);
});

afterNavigate(({ from, type }) => {
	if (type === 'link' && !from?.url.pathname.startsWith('/history/')) {
		saveHistoryScroll(null);
	}
});

function loadList(silent = false): void {
	const request = ++loadRequest;
	if (!silent) status = 'loading';
	database()
		.then((db) => db.finishedWorkouts())
		.then(async (list) => {
			if (request !== loadRequest) return;
			workouts = list;
			status = 'ready';
			if (!silent && pendingScrollY !== null) {
				const target = pendingScrollY;
				pendingScrollY = null;
				await tick();
				if (request === loadRequest) {
					window.scrollTo({ top: target, behavior: 'instant' });
				}
			}
		})
		.catch(() => {
			if (request !== loadRequest || silent) return;
			status = 'failed';
		});
}

$effect(() => {
	loadList();
	return () => {
		loadRequest++;
	};
});

$effect(() => {
	const current = sync.received;
	if (current === lastReceived) return;
	lastReceived = current;
	loadList(true);
});

$effect(() => {
	if (!deletedNotice) return;
	const timer = messageTimer(() => {
		deletedNotice = false;
	});
	timer.start();
	return timer.stop;
});

function rowMeta(workout: Workout): string {
	const lang = i18n.language;
	return [
		formatDate(workout.finishedAt, lang),
		formatDuration(workout.finishedAt - workout.startedAt),
		h.exercises(workout.exerciseIds.length),
	].join(' · ');
}
</script>

<Screen
	title={i18n.messages.shell.tabs.history}
	back={{ href: '/workout', label: i18n.messages.shell.tabs.workout }}
>
	{#if status === 'failed'}
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-ink-2">{h.listFailed}</p>
			<Button variant="quiet" onclick={() => loadList()}>{i18n.messages.shell.failed.retry}</Button>
		</div>
	{:else if status === 'ready' && workouts.length === 0}
		<p class="text-base text-ink-2">{sync.firstDownload ? h.gettingWorkouts : h.empty}</p>
	{:else if status === 'ready'}
		<VirtualList
			items={workouts}
			itemHeight={ROW_HEIGHT}
			label={i18n.messages.shell.tabs.history}
			class="rounded-card bg-surface"
		>
			{#snippet row(workout, index)}
				<a
					href={`/history/${encodeURIComponent(workout.id)}`}
					class={['exercise-row pressable opens', index > 0 && 'divided']}
				>
					<span class="truncate text-base leading-[1.15] font-[560] text-ink">
						{workout.name || h.unnamed}
					</span>
					<span class="truncate text-[13px] leading-4 text-ink-2">{rowMeta(workout)}</span>
				</a>
			{/snippet}
		</VirtualList>
	{:else}
		<Skeleton class="overflow-hidden rounded-card bg-surface">
			{#each Array.from({ length: 8 }).keys() as index (index)}
				<div class="flex h-16 flex-col justify-center gap-2 px-4">
					<div class="h-4 w-2/5 rounded-chip bg-fill"></div>
					<div class="h-3 w-3/5 rounded-chip bg-fill"></div>
				</div>
			{/each}
		</Skeleton>
	{/if}

	<!-- Floats, because the list goes back to where it was scrolled. -->
	<Toast open={deletedNotice} text={h.deleted} kind="trash" />
</Screen>
