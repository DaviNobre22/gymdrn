<script lang="ts">
import { onMount } from 'svelte';
import { database } from '#lib/db/index.ts';
import type { Routine, Workout } from '#lib/db/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { readDraft } from '#lib/routines/draft-read.ts';
import { factsLine } from '#lib/routines/facts.ts';
import { markRoutineStarted } from '#lib/routines/list-state.ts';
import { rotation } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto, preloadCode } from '$app/navigation';
import { watchDay } from './watch-day.ts';
import { doneToday } from './workout.ts';

/** `isMain` is whether the main button of the screen is in here. */
let { text, isMain = $bindable(true) }: { text: NutritionMessages; isMain?: boolean } = $props();

const STARTING_DELAY_MS = 150;
/** A tap this soon after the routine changed by itself was meant for the one before. */
const TAP_GUARD_MS = 400;
/** On a first visit that code still comes from the network, and opening comes first. */
const FIRST_PREPARE_MS = 3000;

const r = $derived(i18n.messages.routines);
const headingId = $props.id();

let view = $state<'loading' | 'failed' | 'ready'>('loading');
let routines = $state.raw<Routine[]>([]);
let finished = $state.raw<Workout[]>([]);
let draftName = $state('');
let now = $state(Date.now());
let starting = $state(false);
let showStarting = $state(false);
let startFailed = $state(false);
let request = 0;
let movedAt = -Infinity;

const next = $derived(rotation(routines, finished)[0]);
const last = $derived(doneToday(finished, now));
// Once started it is open, but this screen is about to leave.
const isOpen = $derived(workoutStore.status === 'open' && !starting);

$effect(() => {
	isMain = view !== 'failed' && (isOpen || !last);
});

/** What is on screen stays until the new lists are read, and when they can't be. */
async function load(): Promise<void> {
	if (starting) return;
	const mine = ++request;
	now = Date.now();
	const before = next?.id;
	try {
		const db = await database();
		const [list, past, draft] = await Promise.all([
			db.list('routines'),
			db.finishedWorkouts(),
			readDraft(),
			// Only once: reading it again could put back what a tap on Start has just changed.
			workoutStore.status === 'none' || workoutStore.load(),
		]);
		if (mine !== request) return;
		if (workoutStore.status === 'failed') throw new Error('No workout');
		routines = list;
		finished = past;
		draftName = draft?.name ?? '';
		if (view === 'ready' && next?.id !== before) movedAt = performance.now();
		view = 'ready';
	} catch {
		if (mine === request && view === 'loading') view = 'failed';
	}
}

function retry(): void {
	view = 'loading';
	void load();
}

onMount(() => {
	const stop = watchDay(load);
	addEventListener('gymdrn:received', load);
	const timer = setTimeout(
		() => {
			void preloadCode('/(workout)/workout').catch(() => {});
			workoutStore.prepare();
		},
		navigator.serviceWorker?.controller ? 100 : FIRST_PREPARE_MS,
	);
	return () => {
		stop();
		removeEventListener('gymdrn:received', load);
		clearTimeout(timer);
		request++;
	};
});

async function start(id?: string): Promise<void> {
	if (starting || performance.now() - movedAt < TAP_GUARD_MS) return;
	starting = true;
	startFailed = false;
	const timer = setTimeout(() => {
		showStarting = true;
	}, STARTING_DELAY_MS);
	const ok = await workoutStore.start(id);
	// Saved but not read back: that screen says so and can try again.
	const isSaved = ok || workoutStore.status === 'failed';
	if (isSaved) {
		if (ok) markRoutineStarted();
		await goto('/workout');
	} else {
		workoutStore.dismissProblem();
		startFailed = true;
	}
	clearTimeout(timer);
	showStarting = false;
	starting = false;
	// The routine may be gone.
	if (!isSaved) await load();
}
</script>

{#if view === 'loading'}
	<Skeleton>
		<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
			<div class="h-5 w-2/5 rounded-chip bg-fill"></div>
			<div class="my-3 h-6 w-3/5 rounded-chip bg-fill"></div>
			<div class="-mt-2 h-5 w-1/2 rounded-chip bg-fill"></div>
			<div class="h-14 w-full rounded-control bg-fill"></div>
		</div>
	</Skeleton>
{:else if view === 'failed'}
	<div class="flex items-center gap-2 rounded-card bg-surface py-2 pr-2 pl-4">
		<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">{r.listFailed}</p>
		<Button variant="quiet" onclick={retry} class="shrink-0">
			{i18n.messages.shell.failed.retry}
		</Button>
	</div>
{:else if last && !isOpen}
	<a
		href={`/history/${encodeURIComponent(last.id)}`}
		class="pressable flex min-h-14 items-center gap-3 rounded-card bg-accent-soft px-4 py-3"
	>
		<span
			class="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent"
		>
			<Icon name="check" class="size-4" />
		</span>
		<span class="min-w-0 flex-1 text-base font-[560] wrap-anywhere">
			{last.name ? text.workoutDone(last.name) : text.workoutDoneText}
		</span>
		<Icon name="back" class="size-4 shrink-0 rotate-180" />
	</a>
{:else}
	<section aria-labelledby={headingId} class="flex flex-col gap-3 rounded-card bg-surface p-4">
		{#if isOpen}
			<h2 id={headingId} class="text-sm font-semibold text-ink-2">{text.workoutOpen}</h2>
			{#if workoutStore.workout?.name}
				<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">
					{workoutStore.workout.name}
				</p>
			{/if}
			<Button href="/workout" class="min-h-14 w-full text-lg">{text.continueWorkout}</Button>
		{:else if next}
			<h2 id={headingId} class="text-sm font-semibold text-ink-2">
				{routines.length === 1 ? r.singleHeading : r.nextHeading}
			</h2>
			<div class="flex flex-col gap-1">
				<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">{next.name}</p>
				<p class="text-sm text-ink-2">{factsLine(next, finished)}</p>
			</div>
			<Button
				aria-disabled={starting || undefined}
				onclick={() => start(next.id)}
				class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
				>{showStarting ? r.starting : r.start(next.name)}</Button
			>
		{:else}
			<div class="flex flex-col gap-1">
				<h2 id={headingId} class="text-xl leading-snug font-bold tracking-tight">{r.firstTitle}</h2>
				<p class="text-base text-ink-2">{r.firstText}</p>
			</div>
			<Button
				href={draftName ? '/routines/draft' : '/routines/new'}
				class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
				>{draftName ? `${r.continueNew} ${draftName}` : r.newRoutine}</Button
			>
			<Button
				variant="quiet"
				aria-disabled={starting || undefined}
				onclick={() => start()}
				class="w-full"
				>{showStarting ? r.starting : r.startEmpty}</Button
			>
		{/if}
		{#if startFailed}
			<p role="alert" class="text-sm text-danger">{i18n.messages.workout.startFailed}</p>
		{/if}
	</section>
{/if}
