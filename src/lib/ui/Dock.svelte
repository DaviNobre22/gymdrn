<script lang="ts">
import { onMount, tick } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import { takePlace } from '#lib/ui/bar.ts';
import Icon from '#lib/ui/Icon.svelte';
import { rest } from '#lib/workout/rest.svelte.ts';
import { type SetField, workoutStore } from '#lib/workout/store.svelte.ts';
import {
	formatTime,
	formatWeight,
	parseReps,
	parseTime,
	parseWeight,
} from '#lib/workout/values.ts';

const TAP_GUARD_MS = 400;
const SAVING_DELAY_MS = 150;

let {
	onFinish,
	onRevealCurrent,
	onFocusField,
}: {
	onFinish: (opener?: HTMLElement | null) => void;
	onRevealCurrent: (exerciseId: string, setId: string) => void;
	onFocusField: (exerciseId: string, setId: string, field: SetField) => void;
} = $props();

const w = $derived(i18n.messages.workout);
const thisRestActive = $derived(
	rest.active && rest.workoutId !== null && rest.workoutId === workoutStore.workout?.id,
);
const thisCanRestart = $derived(
	rest.canRestart && rest.workoutId !== null && rest.workoutId === workoutStore.workout?.id,
);
const current = $derived(workoutStore.current);
const noSets = $derived(workoutStore.doneCount === 0 && workoutStore.notDoneCount === 0);

type DockMode = 'resting' | 'current' | 'finish' | 'empty';
const mode = $derived<DockMode>(
	thisRestActive ? 'resting' : current ? 'current' : noSets ? 'empty' : 'finish',
);

const isPending = $derived(
	!!current && current.entry.desiredDoneAt !== null && current.entry.confirmedDoneAt === null,
);
const isFailed = $derived(!!current && current.entry.markFailed);
let showSaving = $state(false);

$effect(() => {
	if (!isPending) {
		showSaving = false;
		return;
	}
	const timer = setTimeout(() => {
		showSaving = true;
	}, SAVING_DELAY_MS);
	return () => clearTimeout(timer);
});

const summary = $derived.by(() => {
	if (!current) return '';
	const { entry, exerciseId, index } = current;
	const fallback = workoutStore.fallbackRowFor(exerciseId, index);
	if (entry.kind === 'time') {
		const typed = parseTime(entry.minutesText, entry.secondsText);
		const seconds = typed === undefined ? null : (typed ?? fallback.seconds);
		return seconds !== null ? formatTime(seconds) : '—';
	}
	const typedReps = parseReps(entry.repsText);
	const reps = typedReps === undefined ? null : (typedReps ?? fallback.reps);
	const repsText = reps !== null ? String(reps) : '—';
	if (entry.kind === 'reps') return `${repsText}\u00a0${w.units.reps}`;
	const typedWeight = parseWeight(entry.weightText);
	const weight = typedWeight === undefined ? null : (typedWeight ?? fallback.weight);
	const weightText = weight !== null ? formatWeight(weight, i18n.language) : '—';
	return `${weightText}\u00a0${w.units.weight}\u00a0×\u00a0${repsText}`;
});

let dockEl: HTMLElement;
let mainBtnEl = $state<HTMLElement | undefined>(undefined);
let lastMode: DockMode | null = null;
let swappedAt = -Infinity;
let waitingRevealFrom: string | null = null;

onMount(() => takePlace(dockEl));

// Scroll the next current row into view once the set logged from the Dock is confirmed.
$effect(() => {
	// Read first: an effect only runs again for what it has read.
	const next = current;
	if (isFailed) waitingRevealFrom = null;
	if (!waitingRevealFrom || !next || next.entry.id === waitingRevealFrom) return;
	const { exerciseId, entry } = next;
	waitingRevealFrom = null;
	void tick().then(() => onRevealCurrent(exerciseId, entry.id));
});

// Keep the page clear of the taller Dock bar before Screen reads computed styles.
$effect.pre(() => {
	const root = document.documentElement;
	root.style.setProperty('--tab-bar-space', 'calc(4.5rem + var(--tab-bar-gap))');
	return () => root.style.removeProperty('--tab-bar-space');
});

// Runs before the DOM swap so we can tell if keyboard focus was inside the Dock.
$effect.pre(() => {
	const next = mode;
	if (lastMode === null) {
		lastMode = next;
		// It may take the tab bar's place just as a tab is tapped. "Add exercise" does no harm.
		if (next !== 'empty') swappedAt = performance.now();
		return;
	}
	if (next === lastMode) return;
	const hadFocus = !!dockEl && dockEl.contains(document.activeElement);
	lastMode = next;
	swappedAt = performance.now();
	if (hadFocus) {
		void tick().then(() => mainBtnEl?.focus({ preventScroll: true }));
	}
});

// A sheet that closes uncovers the Dock, under a finger that may tap again.
function handleSheetClosed(): void {
	if (mode !== 'empty') swappedAt = performance.now();
}

// A second tap or key press, meant for what was there before, must never skip a rest or log a set.
function guard(event: MouseEvent): void {
	if (event.timeStamp - swappedAt >= TAP_GUARD_MS) return;
	event.preventDefault();
	event.stopPropagation();
}

/** Holding Enter down is one press. */
function ignoreRepeat(event: KeyboardEvent): void {
	if (event.repeat && event.key === 'Enter') event.preventDefault();
}

function handleSetDone(): void {
	if (!current || showSaving) return;
	const { exerciseId, entry, index } = current;
	const result = workoutStore.toggleDone(entry, index);
	if (result.focusField) {
		onFocusField(exerciseId, entry.id, result.focusField);
		return;
	}
	waitingRevealFrom = entry.id;
}
</script>

<svelte:document onclosecapture={handleSheetClosed} />

<!-- The buttons in it are what is pressed: this only stops what comes too soon. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<section
	bind:this={dockEl}
	aria-label={w.dock.label}
	onclickcapture={guard}
	onkeydowncapture={ignoreRepeat}
	class="dock glass fixed z-10 mx-auto flex max-w-md items-center gap-2"
>
	{#if mode === 'resting'}
		<time
			role="timer"
			aria-label={w.dock.timer}
			class="min-w-0 flex-1 text-[2rem] leading-none font-semibold text-ink tabular-nums"
		>
			{formatTime(rest.left)}
		</time>
		<Button
			variant="quiet"
			aria-label={w.dock.less}
			onclick={() => rest.add(-15)}
			class="w-12 shrink-0 px-0!"
		>
			−15
		</Button>
		<Button
			variant="quiet"
			aria-label={w.dock.more}
			onclick={() => rest.add(15)}
			class="w-12 shrink-0 px-0!"
		>
			+15
		</Button>
		<Button
			variant="primary"
			bind:element={mainBtnEl}
			onclick={() => rest.skip()}
			class="shrink-0 px-3!"
		>
			{w.dock.skip}
		</Button>
		<div aria-hidden="true" class="progress">
			<div class="progress-bar" style:transform="scaleX({rest.fraction})"></div>
		</div>
	{:else if mode === 'current' && current}
		<button
			type="button"
			onclick={() => onRevealCurrent(current.exerciseId, current.entry.id)}
			class="option reveal-btn pressable flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-control text-left leading-tight"
		>
			<span class="w-full truncate text-sm font-medium text-ink">
				{isFailed ? w.dock.notSaved : w.dock.setOf(current.index + 1, current.count)}
			</span>
			<span class="w-full truncate text-base font-semibold text-ink tabular-nums">{summary}</span>
		</button>
		{#if thisCanRestart}
			<Button variant="quiet" icon aria-label={w.dock.restart} onclick={() => rest.restart()}>
				<Icon name="timer" />
			</Button>
		{/if}
		<Button
			variant="primary"
			bind:element={mainBtnEl}
			aria-disabled={showSaving || undefined}
			onclick={handleSetDone}
			class="shrink-0 px-3!"
		>
			{#if showSaving}
				{w.dock.saving}
			{:else if isFailed}
				{w.dock.retry}
			{:else}
				{#if !thisCanRestart}
					<Icon name="check" class="size-5 shrink-0" />
				{/if}
				{w.dock.done}
			{/if}
		</Button>
	{:else if mode === 'finish'}
		{#if thisCanRestart}
			<Button variant="quiet" icon aria-label={w.dock.restart} onclick={() => rest.restart()}>
				<Icon name="timer" />
			</Button>
		{/if}
		<Button
			variant="primary"
			bind:element={mainBtnEl}
			onclick={() => onFinish(mainBtnEl)}
			class="min-w-0 flex-1"
		>
			{w.finishConfirm}
		</Button>
	{:else}
		<Button variant="primary" href="/workout/add" bind:element={mainBtnEl} class="w-full">
			<Icon name="plus" />
			{w.addExercise}
		</Button>
	{/if}
</section>

<style>
.dock {
	right: max(0.75rem, env(safe-area-inset-right));
	bottom: var(--tab-bar-gap);
	left: max(0.75rem, env(safe-area-inset-left));
	min-height: 72px;
	padding: 12px;
}

.progress {
	position: absolute;
	right: var(--radius-float);
	bottom: 4px;
	left: var(--radius-float);
	height: 3px;
	overflow: hidden;
	border-radius: 999px;
	background-color: var(--color-glass-fill);
	pointer-events: none;
}

.progress-bar {
	height: 100%;
	width: 100%;
	transform-origin: left center;
	background-color: var(--color-accent);
	transition: transform 1s linear;
}

@media (hover: hover) and (pointer: fine) {
	.reveal-btn:hover {
		background-color: var(--color-glass-fill);
	}
}

.reveal-btn:focus-visible {
	outline: 2px solid var(--color-ink);
	outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
	.progress-bar {
		transition: none;
	}
}
</style>
