<script lang="ts">
import { onMount, type Snippet, tick } from 'svelte';
import { database } from '#lib/db/index.ts';
import type { Routine, Workout } from '#lib/db/types.ts';
import { formatDate } from '#lib/history/format.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { readDraft } from '#lib/routines/draft-read.ts';
import { lastDone, rotation, setCount } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';

const STARTING_DELAY_MS = 150;
const TAP_GUARD_MS = 400;

let {
	routineNotice = null,
	problem,
	onStart,
	onReady,
}: {
	routineNotice?: 'deleted' | 'saved' | null;
	/** What went wrong with the last workout or start. */
	problem: Snippet;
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
let draftName = $state<string | null>(null);
let startingId = $state<string | null>(null);
let showStarting = $state(false);
let startingTimer: ReturnType<typeof setTimeout> | null = null;
let loadRequest = 0;
let movedAt = -Infinity;
let rootEl = $state<HTMLDivElement | undefined>(undefined);

const ordered = $derived(rotation(routines, finished));
const first = $derived(ordered[0] ?? null);
const others = $derived(ordered.slice(1));
const heading = $derived(routines.length === 1 ? r.singleHeading : r.nextHeading);
const savedNotice = $derived(workoutStore.savedNotice);
const busy = $derived(startingId !== null || undefined);
const startingEmpty = $derived(startingId === '' && showStarting);
const make = $derived(
	draftName
		? { href: '/routines/draft', icon: 'edit' as const }
		: { href: '/routines/new', icon: 'plus' as const },
);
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
	let next: 'failed' | 'ready' = 'ready';
	let list: Routine[] = [];
	let past: Workout[] = [];
	const draftPromise = readDraft().catch(() => null);
	try {
		const db = await database();
		list = await db.list('routines');
		if (list.length > 0) past = await db.finishedWorkouts();
	} catch {
		list = [];
		next = 'failed';
	}
	const draft = await draftPromise;
	if (request !== loadRequest) return;
	routines = list;
	finished = past;
	draftName = draft?.name ?? null;
	loadState = next;
	await tick();
	if (request !== loadRequest) return;
	onReady?.();
	// After the first paint: opening comes first, then a start that needs no download.
	if (list.length > 0) requestAnimationFrame(() => setTimeout(workoutStore.prepare));
}

function factsLine(item: Routine): string {
	const parts = [h.exercises(item.exercises.length), r.sets(setCount(item.exercises))];
	const doneAt = lastDone(item, finished);
	if (doneAt !== null) parts.push(r.lastDone(formatDate(doneAt, i18n.language)));
	return parts.join(' · ');
}

async function handleStart(routineId?: string): Promise<void> {
	// Meant for the routine that was here before the list changed by itself.
	if (startingId !== null || performance.now() - movedAt < TAP_GUARD_MS) return;
	startingId = routineId ?? '';
	showStarting = false;
	clearStartingTimer();
	startingTimer = setTimeout(() => {
		showStarting = true;
	}, STARTING_DELAY_MS);
	const ok = await onStart(routineId);
	clearStartingTimer();
	showStarting = false;
	startingId = null;
	if (!ok) await refreshRoutines();
}

/** After a failed start or a sync. What is on screen stays until the new list is read. */
async function refreshRoutines(arrived?: Event): Promise<void> {
	if (loadState === 'loading') return loadRoutines();
	const request = ++loadRequest;
	try {
		const db = await database();
		const [list, past] = await Promise.all([db.list('routines'), db.finishedWorkouts()]);
		if (request !== loadRequest) return;
		const before = ordered.map(({ id }) => id).join();
		const active = document.activeElement;
		const find = (selector: string) => {
			const all = rootEl?.querySelectorAll<HTMLElement>(selector);
			return all?.[all.length - 1];
		};
		// Both are replaced when the first routine comes or the last goes.
		const same = ['[data-start]', `[href="${make.href}"]`].find(
			(selector) => active && active === find(selector),
		);
		routines = list;
		finished = past;
		loadState = 'ready';
		// After a failed start the next tap is meant.
		if (arrived && ordered.map(({ id }) => id).join() !== before) movedAt = performance.now();
		if (same) {
			await tick();
			if (request === loadRequest && active && !active.isConnected) {
				find(same)?.focus({ preventScroll: true });
			}
		}
	} catch {
		// The old list is still good, and a failed start is told by itself.
	}
}

onMount(() => {
	void loadRoutines();
	addEventListener('gymdrn:received', refreshRoutines);
	return () => {
		removeEventListener('gymdrn:received', refreshRoutines);
		loadRequest++;
		clearStartingTimer();
	};
});
</script>

{#snippet makeLabel(inCard = false)}
	{#if draftName}
		<span class={['min-w-0', inCard ? 'text-left' : 'w-full']}>
			<span class={['block', inCard && 'leading-tight']}>{r.continueNew}</span>{' '}<span
				class={[
					'block truncate text-[13px] leading-4 font-normal',
					inCard ? 'opacity-80' : 'text-ink-2',
				]}
				>{draftName}</span
			>
		</span>
	{:else}
		<span class="max-w-full min-w-0 wrap-anywhere">{r.newRoutine}</span>
	{/if}
{/snippet}

{#if loadState === 'loading'}
	<Skeleton class="w-full">
		<div class="flex flex-col gap-6">
			<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
				<div class="h-5 w-2/5 rounded-chip bg-fill"></div>
				<div class="my-3 h-6 w-3/5 rounded-chip bg-fill"></div>
				<div class="-mt-2 h-5 w-1/2 rounded-chip bg-fill"></div>
				<div class="h-14 w-full rounded-control bg-fill"></div>
			</div>
			<div class="grid grid-cols-2 gap-3">
				<div class="h-28 rounded-card bg-fill"></div>
				<div class="h-28 rounded-card bg-fill"></div>
			</div>
		</div>
	</Skeleton>
{:else}
	<div bind:this={rootEl} class="flex w-full flex-col gap-6">
		{#if routineNotice}
			<p role="status" class="text-base font-medium text-ink">
				{routineNotice === 'saved' ? r.saved : r.deleted}
			</p>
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
		{#if loadState === 'failed'}
			<div
				class="flex items-center gap-2 rounded-control border border-danger bg-surface py-1 pr-1 pl-4"
			>
				<p role="alert" class="min-w-0 flex-1 py-2 text-base text-danger">{r.listFailed}</p>
				<Button variant="plain" onclick={loadRoutines} class="shrink-0">
					{i18n.messages.shell.failed.retry}
				</Button>
			</div>
		{/if}
		{@render problem()}

		{#if first}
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
					data-start
					aria-disabled={busy}
					onclick={() => handleStart(first.id)}
					class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
				>
					{startingId === first.id && showStarting ? r.starting : r.start(first.name)}
				</Button>
			</section>

			<div class="tiles grid grid-cols-2 gap-3">
				<Button
					variant="quiet"
					href={make.href}
					class="min-w-0 flex-col items-start gap-3 p-4 text-left leading-snug wrap-anywhere"
				>
					<Icon name={make.icon} class="size-6 shrink-0" />
					{@render makeLabel()}
				</Button>
				<Button
					variant="quiet"
					data-start
					aria-disabled={busy}
					onclick={() => handleStart()}
					class="min-w-0 flex-col items-start gap-3 p-4 text-left leading-snug wrap-anywhere"
				>
					<Icon name="workout" class="size-6 shrink-0" />
					<span class="grid max-w-full wrap-anywhere">
						<span
							aria-hidden={startingEmpty || undefined}
							class={['col-start-1 row-start-1', startingEmpty && 'invisible']}
							>{r.startEmpty}</span
						>
						{#if startingEmpty}
							<span class="col-start-1 row-start-1">{r.starting}</span>
						{/if}
					</span>
				</Button>
			</div>

			{#if others.length > 0}
				<section aria-labelledby={othersHeadingId} class="flex flex-col gap-2">
					<div class="flex items-center justify-between gap-3">
						<h2 id={othersHeadingId} class="min-w-0 text-sm font-semibold text-ink-2">
							{r.others}
						</h2>
						<Button variant="plain" href="/routines" class="-mr-4 shrink-0 text-sm"
							>{r.changeOrder}</Button
						>
					</div>
					<ul class="overflow-hidden rounded-card bg-surface">
						{#each others as item (item.id)}
							<li class="relative flex min-w-0 items-center gap-3 px-4 py-3">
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
									aria-disabled={busy}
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
		{:else}
			{#if loadState === 'ready'}
				<section
					aria-labelledby={nextHeadingId}
					class="flex flex-col gap-3 rounded-card bg-surface p-4"
				>
					<div class="flex flex-col gap-1">
						<h2 id={nextHeadingId} class="text-xl leading-snug font-bold tracking-tight text-ink">
							{r.firstTitle}
						</h2>
						<p class="text-base text-ink-2">{r.firstText}</p>
					</div>
					<Button
						href={make.href}
						class="min-h-14 w-full py-2 text-center text-lg leading-snug wrap-anywhere"
					>
						<Icon name={make.icon} class="size-6 shrink-0" />
						{@render makeLabel(true)}
					</Button>
				</section>
			{/if}
			<Button
				data-start
				variant={loadState === 'failed' ? 'primary' : 'quiet'}
				aria-disabled={busy}
				onclick={() => handleStart()}
				class="min-h-14 w-full text-lg"
			>
				{startingEmpty ? r.starting : w.start}
			</Button>
		{/if}
	</div>
{/if}

<style>
.tiles {
	--color-fill: var(--color-tile);
}

.tiles :global(.quiet) {
	min-height: 6rem;
	justify-content: space-between;
	border-radius: var(--radius-card);
	box-shadow: inset 0 0 0 1px var(--color-tile-edge);
}

li + li::before {
	position: absolute;
	inset: 0 0 auto 1rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}
</style>
