<script lang="ts">
import { onMount } from 'svelte';
import { database } from '#lib/db/index.ts';
import type { Routine, Workout } from '#lib/db/types.ts';
import { formatDate } from '#lib/history/format.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { markRoutineStarted } from '#lib/routines/list-state.ts';
import { lastDone, rotation, setCount } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { goto } from '$app/navigation';
import { doneToday } from './workout.ts';

let { text, done = $bindable(false) }: { text: NutritionMessages; done?: boolean } = $props();

const r = $derived(i18n.messages.routines);
const headingId = $props.id();

let view = $state<'loading' | 'failed' | 'ready'>('loading');
let routines = $state.raw<Routine[]>([]);
let finished = $state.raw<Workout[]>([]);
let starting = $state(false);
let startFailed = $state(false);

const next = $derived(rotation(routines, finished)[0] ?? null);
const last = $derived(doneToday(finished, Date.now()));

$effect(() => {
	done = !!last && workoutStore.status !== 'open';
});

async function load(): Promise<void> {
	try {
		const db = await database();
		const [list, past] = await Promise.all([
			db.list('routines'),
			db.finishedWorkouts(),
			workoutStore.load(),
		]);
		routines = list;
		finished = past;
		view = workoutStore.status === 'failed' ? 'failed' : 'ready';
	} catch {
		view = 'failed';
	}
}

onMount(() => {
	void load();
	addEventListener('gymdrn:received', load);
	return () => removeEventListener('gymdrn:received', load);
});

function facts(routine: Routine): string {
	const parts = [
		i18n.messages.history.exercises(routine.exercises.length),
		r.sets(setCount(routine.exercises)),
	];
	const at = lastDone(routine, finished);
	if (at !== null) parts.push(r.lastDone(formatDate(at, i18n.language)));
	return parts.join(' · ');
}

async function start(id?: string): Promise<void> {
	if (starting) return;
	starting = true;
	startFailed = false;
	if (await workoutStore.start(id)) {
		markRoutineStarted();
		await goto('/');
	} else {
		workoutStore.dismissProblem();
		startFailed = true;
	}
	starting = false;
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
		<Button variant="quiet" onclick={load} class="shrink-0">
			{i18n.messages.shell.failed.retry}
		</Button>
	</div>
{:else if workoutStore.status === 'open'}
	<section aria-labelledby={headingId} class="flex flex-col gap-3 rounded-card bg-surface p-4">
		<h2 id={headingId} class="text-sm font-semibold text-ink-2">{text.workoutOpen}</h2>
		{#if workoutStore.workout?.name}
			<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">
				{workoutStore.workout.name}
			</p>
		{/if}
		<Button href="/" class="min-h-14 w-full text-lg">{text.continueWorkout}</Button>
	</section>
{:else if last}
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
		{#if next}
			<h2 id={headingId} class="text-sm font-semibold text-ink-2">
				{routines.length === 1 ? r.singleHeading : r.nextHeading}
			</h2>
			<div class="flex flex-col gap-1">
				<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">{next.name}</p>
				<p class="text-sm text-ink-2">{facts(next)}</p>
			</div>
			<Button
				aria-disabled={starting || undefined}
				onclick={() => start(next.id)}
				class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
				>{r.start(next.name)}</Button
			>
		{:else}
			<div class="flex flex-col gap-1">
				<h2 id={headingId} class="text-xl font-bold tracking-tight">{r.firstTitle}</h2>
				<p class="text-base text-ink-2">{r.firstText}</p>
			</div>
			<Button href="/routines/new" class="min-h-14 w-full text-lg">{r.newRoutine}</Button>
			<Button
				variant="quiet"
				aria-disabled={starting || undefined}
				onclick={() => start()}
				class="w-full"
				>{r.startEmpty}</Button
			>
		{/if}
		{#if startFailed}
			<p role="alert" class="text-sm text-danger">{text.startFailed}</p>
		{/if}
	</section>
{/if}
