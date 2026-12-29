<script lang="ts">
import { onMount, tick } from 'svelte';
import { database } from '#lib/db/index.ts';
import type { Routine, Workout } from '#lib/db/types.ts';
import { formatDate } from '#lib/history/format.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { lastDone, rotation, setCount } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';

const STARTING_DELAY_MS = 150;

let {
	deletedNotice = false,
	onStart,
	onReady,
}: {
	deletedNotice?: boolean;
	onStart: (routineId?: string) => Promise<boolean>;
	onReady?: () => void;
} = $props();

const w = $derived(i18n.messages.workout);
const h = $derived(i18n.messages.history);
const r = $derived(i18n.messages.routines);

const uid = $props.id();
const nextHeadingId = `${uid}-next`;
const othersHeadingId = `${uid}-others`;

let loadState = $state<'loading' | 'failed' | 'ready'>('loading');
let routines = $state.raw<Routine[]>([]);
let finished = $state.raw<Workout[]>([]);
let startingId = $state<string | null>(null);
let showStarting = $state(false);
let startingTimer: ReturnType<typeof setTimeout> | null = null;
let loadRequest = 0;

const ordered = $derived(rotation(routines, finished));
const first = $derived(ordered[0] ?? null);
const others = $derived(ordered.slice(1));
const heading = $derived(routines.length === 1 ? r.singleHeading : r.nextHeading);
const savedNotice = $derived(workoutStore.savedNotice);
const canSaveAsRoutine = $derived(
	Boolean(
		savedNotice &&
			loadState === 'ready' &&
			!routines.some((item) => item.name === savedNotice.name),
	),
);

function clearStartingTimer(): void {
	if (startingTimer !== null) {
		clearTimeout(startingTimer);
		startingTimer = null;
	}
}

async function loadRoutines(): Promise<void> {
	const request = ++loadRequest;
	loadState = 'loading';
	try {
		const db = await database();
		const list = await db.list('routines');
		if (request !== loadRequest) return;
		if (list.length > 0) {
			workoutStore.prepare();
			const past = await db.finishedWorkouts();
			if (request !== loadRequest) return;
			routines = list;
			finished = past;
		} else {
			routines = [];
			finished = [];
		}
		loadState = 'ready';
		await tick();
		if (request === loadRequest) onReady?.();
	} catch {
		if (request !== loadRequest) return;
		routines = [];
		finished = [];
		loadState = 'failed';
		await tick();
		if (request === loadRequest) onReady?.();
	}
}

function factsLine(item: Routine): string {
	const parts = [h.exercises(item.exercises.length), r.sets(setCount(item.exercises))];
	const doneAt = lastDone(item, finished);
	if (doneAt !== null) parts.push(r.lastDone(formatDate(doneAt, i18n.language)));
	return parts.join(' · ');
}

async function handleStart(routineId?: string): Promise<void> {
	if (startingId !== null) return;
	startingId = routineId ?? '';
	showStarting = false;
	clearStartingTimer();
	startingTimer = setTimeout(() => {
		showStarting = true;
	}, STARTING_DELAY_MS);
	const ok = await onStart(routineId);
	clearStartingTimer();
	showStarting = false;
	if (!ok) startingId = null;
}

onMount(() => {
	void loadRoutines();
	return () => {
		loadRequest++;
		clearStartingTimer();
	};
});
</script>

{#snippet statusLines()}
	{#if deletedNotice}
		<p role="status" class="text-base font-medium text-ink">{r.deleted}</p>
	{/if}
	{#if savedNotice}
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
			<p role="status" class="text-base font-medium text-ink">{w.saved}</p>
			{#if canSaveAsRoutine}
				<Button variant="plain" href={`/routines/new?from=${encodeURIComponent(savedNotice.id)}`}>
					{r.saveAs}
				</Button>
			{/if}
		</div>
	{/if}
{/snippet}

{#if loadState === 'loading'}
	<Skeleton class="flex w-full flex-col gap-4">
		<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
			<div class="h-4 w-2/5 rounded-chip bg-fill"></div>
			<div class="h-6 w-3/5 rounded-chip bg-fill"></div>
			<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
			<div class="h-14 w-full rounded-control bg-fill"></div>
		</div>
	</Skeleton>
{:else if loadState === 'failed'}
	<div class="flex w-full flex-col items-start gap-4">
		{@render statusLines()}
		<div
			class="flex w-full items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4"
		>
			<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">{r.listFailed}</p>
			<Button variant="plain" onclick={loadRoutines} class="shrink-0">
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
		{#if workoutStore.actionError}
			<div
				data-message
				class="flex w-full items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4"
			>
				<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">
					{w[workoutStore.actionError]}
				</p>
			</div>
		{/if}
		<Button
			aria-disabled={startingId !== null || undefined}
			onclick={() => handleStart()}
			class="min-h-14 w-full text-lg"
		>
			{startingId === '' && showStarting ? r.starting : w.start}
		</Button>
	</div>
{:else if !first}
	<div class="flex w-full flex-col items-start gap-4">
		{@render statusLines()}
		{#if workoutStore.actionError}
			<div
				data-message
				class="flex w-full items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4"
			>
				<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">
					{w[workoutStore.actionError]}
				</p>
			</div>
		{/if}
		<Button
			aria-disabled={startingId !== null || undefined}
			onclick={() => handleStart()}
			class="min-h-14 w-full text-lg"
		>
			{startingId === '' && showStarting ? r.starting : w.start}
		</Button>
		<Button variant="plain" href="/routines/new">{r.newRoutine}</Button>
	</div>
{:else}
	<div class="flex w-full flex-col gap-6">
		{@render statusLines()}
		{#if workoutStore.actionError}
			<div
				data-message
				class="flex w-full items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4"
			>
				<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">
					{w[workoutStore.actionError]}
				</p>
			</div>
		{/if}

		<section
			aria-labelledby={nextHeadingId}
			class="flex flex-col gap-3 rounded-card bg-surface p-4"
		>
			<h2 id={nextHeadingId} class="text-sm font-semibold text-ink-2">{heading}</h2>
			<div class="flex flex-col gap-1">
				<a
					href={`/routines/${encodeURIComponent(first.id)}`}
					class="pressable inline-flex min-h-12 w-full items-center gap-1 rounded-control text-xl leading-snug font-bold tracking-tight text-ink underline-offset-4 hover:underline"
				>
					<span class="min-w-0 wrap-anywhere">{first.name}</span>
					<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
				</a>
				<p class="text-sm text-ink-2">{factsLine(first)}</p>
			</div>
			<Button
				aria-disabled={startingId !== null || undefined}
				onclick={() => handleStart(first.id)}
				class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
			>
				{startingId === first.id && showStarting ? r.starting : r.start(first.name)}
			</Button>
		</section>

		{#if others.length > 0}
			<section aria-labelledby={othersHeadingId} class="flex flex-col gap-2">
				<h2 id={othersHeadingId} class="text-sm font-semibold text-ink-2">{r.others}</h2>
				<ul class="overflow-hidden rounded-card bg-surface">
					{#each others as item, index (item.id)}
						<li
							class={[
								'routine-row flex min-w-0 items-center gap-3 px-4 py-3',
								index > 0 && 'divided',
							]}
						>
							<a
								href={`/routines/${encodeURIComponent(item.id)}`}
								class="pressable flex min-h-12 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-control underline-offset-4 hover:underline"
							>
								<span
									class="inline-flex min-w-0 items-center gap-1 text-base leading-snug font-[560] text-ink"
								>
									<span class="min-w-0 wrap-anywhere">{item.name}</span>
									<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
								</span>
								<span class="text-[13px] leading-4 text-ink-2">{factsLine(item)}</span>
							</a>
							<Button
								variant="quiet"
								aria-label={r.start(item.name)}
								aria-disabled={startingId !== null || undefined}
								onclick={() => handleStart(item.id)}
								class="shrink-0"
							>
								{startingId === item.id && showStarting ? r.starting : r.startShort}
							</Button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<div class="flex flex-col gap-3">
			<div class="flex flex-wrap gap-2">
				<Button variant="plain" href="/routines/new">{r.newRoutine}</Button>
				{#if routines.length >= 2}
					<Button variant="plain" href="/routines">{r.changeOrder}</Button>
				{/if}
			</div>
			<Button
				variant="quiet"
				aria-disabled={startingId !== null || undefined}
				onclick={() => handleStart()}
				class="w-full"
			>
				{startingId === '' && showStarting ? r.starting : r.startEmpty}
			</Button>
		</div>
	</div>
{/if}

<style>
.routine-row {
	position: relative;
}

.routine-row.divided::before {
	position: absolute;
	inset: 0 0 auto 1rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}
</style>
