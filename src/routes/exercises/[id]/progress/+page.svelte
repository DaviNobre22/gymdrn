<script lang="ts">
import { database } from '#lib/db/index.ts';
import type { Workout, WorkoutSet } from '#lib/db/types.ts';
import { formatDate, formatSet, formatValue } from '#lib/history/format.ts';
import ProgressChart from '#lib/history/ProgressChart.svelte';
import {
	filterByRange,
	type PersonalRecord,
	progressOf,
	type RecordName,
	type TimeRange,
} from '#lib/history/progress.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Choice from '#lib/ui/Choice.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import VirtualList from '#lib/ui/VirtualList.svelte';
import '#lib/ui/exercise-row.css';
import { page } from '$app/state';
import type { PageProps } from './$types';

const ROW_HEIGHT = 64;
const NINETY_DAYS_MS = 90 * 86_400_000;

const MEDAL =
	'M216,96A88,88,0,1,0,72,163.83V240a8,8,0,0,0,11.58,7.16L128,225l44.43,22.21A8.07,8.07,0,0,0,176,248a8,8,0,0,0,8-8V163.83A87.85,87.85,0,0,0,216,96ZM56,96a72,72,0,1,1,72,72A72.08,72.08,0,0,1,56,96Zm16,0a56,56,0,1,1,56,56A56.06,56.06,0,0,1,72,96Z';

let { data }: PageProps = $props();

const exercise = $derived(data.exercise);
const h = $derived(i18n.messages.history);
const title = $derived(exercise[i18n.language]);
const backWorkoutId = $derived(page.url.searchParams.get('workout'));

const uid = $props.id();
const recordsHeadingId = `${uid}-records`;
const progressHeadingId = `${uid}-progress`;
const workoutsHeadingId = `${uid}-workouts`;

let status = $state<'loading' | 'failed' | 'ready'>('loading');
let sets = $state.raw<WorkoutSet[]>([]);
let openWorkoutId = $state<string | null>(null);
let backWorkout = $state.raw<Workout | null>(null);
let chartMetric = $state<'weight' | 'oneRepMax'>('weight');
let range = $state<TimeRange>('all');
let loadRequest = 0;

function loadProgress(id = exercise.id, workoutId = backWorkoutId): void {
	const request = ++loadRequest;
	status = 'loading';
	sets = [];
	openWorkoutId = null;
	backWorkout = null;
	chartMetric = 'weight';
	range = 'all';

	database()
		.then(async (db) => {
			const [done, open, origin] = await Promise.all([
				db.doneSets(id),
				db.openWorkout(),
				workoutId ? db.get('workouts', workoutId) : Promise.resolve(undefined),
			]);
			if (request !== loadRequest) return;
			sets = done;
			openWorkoutId = open?.id ?? null;
			backWorkout = origin ?? null;
			status = 'ready';
		})
		.catch(() => {
			if (request !== loadRequest) return;
			status = 'failed';
		});
}

$effect(() => {
	loadProgress(exercise.id, backWorkoutId);
	return () => {
		loadRequest++;
	};
});

const back = $derived.by(() => {
	if (backWorkoutId) {
		return {
			href: `/history/${encodeURIComponent(backWorkoutId)}`,
			label: backWorkout?.name || h.unnamed,
		};
	}
	return {
		href: `/exercises/${encodeURIComponent(exercise.id)}`,
		label: title,
	};
});

const progress = $derived(progressOf(sets, exercise.kind));
const newestPoints = $derived(progress ? [...progress.points].reverse() : []);
const canToggleMetric = $derived(
	Boolean(progress && progress.kind === 'weight' && progress.oneRepMaxPoints.length > 0),
);
const activeMetric = $derived<RecordName>(
	progress ? (canToggleMetric ? chartMetric : progress.kind) : 'weight',
);
const activePoints = $derived(
	progress ? (activeMetric === 'oneRepMax' ? progress.oneRepMaxPoints : progress.points) : [],
);
const showRange = $derived.by(() => {
	if (!progress) return false;
	const first = progress.points[0];
	const last = progress.points.at(-1);
	return Boolean(first && last && last.at - first.at > NINETY_DAYS_MS);
});
const visiblePoints = $derived(showRange ? filterByRange(activePoints, range) : activePoints);
const metricOptions = $derived([
	{ value: 'weight' as const, label: h.names.weight },
	{ value: 'oneRepMax' as const, label: h.names.oneRepMax },
]);
const rangeOptions = $derived([
	{ value: '3m' as const, label: h.ranges['3m'] },
	{ value: '1y' as const, label: h.ranges['1y'] },
	{ value: 'all' as const, label: h.ranges.all },
]);

function workoutHref(workoutId: string): string {
	return workoutId === openWorkoutId ? '/workout' : `/history/${encodeURIComponent(workoutId)}`;
}

function recordHeadline(record: PersonalRecord): string {
	if (record.name === 'oneRepMax') {
		const rounded = Math.round(record.value * 10) / 10;
		return formatValue(rounded, 'weight', i18n.language);
	}
	return formatSet(record.set, i18n.language);
}

function recordMeta(record: PersonalRecord): string {
	return `${h.names[record.name]} · ${formatDate(record.set.doneAt ?? 0, i18n.language)}`;
}
</script>

{#snippet infoAction()}
	<Button variant="quiet" href={`/exercises/${encodeURIComponent(exercise.id)}`}>
		{h.exerciseInfo}
	</Button>
{/snippet}

<Screen {title} {back} action={backWorkoutId ? infoAction : undefined}>
	{#if status === 'failed'}
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-ink-2">{h.progressFailed}</p>
			<Button variant="quiet" onclick={() => loadProgress()}>
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
	{:else if status === 'ready' && !progress}
		<p class="text-base text-ink-2">{h.progressEmpty}</p>
	{:else if status === 'ready' && progress}
		<section aria-labelledby={recordsHeadingId} class="flex flex-col gap-3">
			<h2 id={recordsHeadingId} class="text-xl font-bold tracking-tight text-ink">
				{h.records}
			</h2>
			<ul class="overflow-hidden rounded-card bg-surface">
				{#each progress.records as record, index (record.name)}
					<li>
						<a
							href={workoutHref(record.set.workoutId)}
							class={[
								'record-row pressable flex min-h-16 items-center gap-3 px-4 py-2',
								index > 0 && 'divided',
							]}
						>
							<span
								class="flex size-9 shrink-0 items-center justify-center rounded-full bg-record text-on-record"
							>
								<Icon path={MEDAL} class="size-5" />
							</span>
							<span class="flex min-w-0 flex-1 flex-col gap-0.5">
								<span class="text-base leading-[1.15] font-[560] text-ink">
									{recordHeadline(record)}
								</span>
								<span class="text-[13px] leading-4 text-ink-2">{recordMeta(record)}</span>
							</span>
							<Icon name="back" class="size-6 shrink-0 rotate-180 text-ink-2" />
						</a>
					</li>
				{/each}
			</ul>
		</section>

		<section aria-labelledby={progressHeadingId} class="flex flex-col gap-3">
			<h2 id={progressHeadingId} class="text-xl font-bold tracking-tight text-ink">
				{h.progress}
			</h2>
			{#if canToggleMetric}
				<Choice label={h.metricLabel} options={metricOptions} bind:value={chartMetric} />
			{/if}
			{#if showRange}
				<Choice label={h.rangeLabel} options={rangeOptions} bind:value={range} />
			{/if}
			<div class="rounded-card bg-surface p-4">
				{#if visiblePoints.length === 0}
					<p
						class="flex min-h-[212px] items-center justify-center text-center text-base text-ink-2"
					>
						{h.rangeEmpty}
					</p>
				{:else}
					<ProgressChart
						points={visiblePoints}
						kind={progress.kind}
						metric={activeMetric}
						label={h.chart(h.names[activeMetric])}
					/>
				{/if}
			</div>
		</section>

		<section aria-labelledby={workoutsHeadingId} class="flex flex-col gap-3">
			<h2 id={workoutsHeadingId} class="text-xl font-bold tracking-tight text-ink">
				{h.workouts}
			</h2>
			<VirtualList
				items={newestPoints}
				itemHeight={ROW_HEIGHT}
				label={h.workouts}
				class="rounded-card bg-surface"
			>
				{#snippet row(point, index)}
					<a
						href={workoutHref(point.workoutId)}
						class={['exercise-row pressable opens', index > 0 && 'divided']}
					>
						<span class="truncate text-base leading-[1.15] font-[560] text-ink">
							{formatSet(point.set, i18n.language)}
						</span>
						<span class="truncate text-[13px] leading-4 text-ink-2">
							{formatDate(point.at, i18n.language)}
						</span>
					</a>
				{/snippet}
			</VirtualList>
		</section>
	{:else}
		<Skeleton>
			<div class="mb-3 h-6 w-28 rounded-chip bg-fill"></div>
			<div class="mb-6 overflow-hidden rounded-card bg-surface">
				{#each Array.from({ length: 2 }).keys() as index (index)}
					<div class="flex h-16 items-center gap-3 px-4">
						<div class="size-9 rounded-full bg-fill"></div>
						<div class="flex flex-1 flex-col gap-2">
							<div class="h-4 w-1/3 rounded-chip bg-fill"></div>
							<div class="h-3 w-1/2 rounded-chip bg-fill"></div>
						</div>
					</div>
				{/each}
			</div>
			<div class="mb-3 h-6 w-28 rounded-chip bg-fill"></div>
			<div class="mb-6 h-[244px] rounded-card bg-surface"></div>
			<div class="mb-3 h-6 w-28 rounded-chip bg-fill"></div>
			<div class="overflow-hidden rounded-card bg-surface">
				{#each Array.from({ length: 3 }).keys() as index (index)}
					<div class="flex h-16 flex-col justify-center gap-2 px-4">
						<div class="h-4 w-1/3 rounded-chip bg-fill"></div>
						<div class="h-3 w-1/4 rounded-chip bg-fill"></div>
					</div>
				{/each}
			</div>
		</Skeleton>
	{/if}
</Screen>

<style>
.record-row {
	position: relative;
}

.record-row.divided::before {
	position: absolute;
	inset: 0 0 auto 4rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}

.record-row:active {
	background-color: var(--color-fill);
}

.record-row:focus-visible {
	outline-offset: -2px;
}

@media (hover: hover) and (pointer: fine) {
	.record-row:hover {
		background-color: var(--color-fill);
	}
}
</style>
