<script lang="ts">
import { onMount } from 'svelte';
import type { WorkoutSet } from '#lib/db/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Icon from '#lib/ui/Icon.svelte';
import { type SetField, type SetState, workoutStore } from '#lib/workout/store.svelte.ts';
import { formatTime, formatWeight, splitTime } from '#lib/workout/values.ts';
import { beforeNavigate } from '$app/navigation';

let {
	entry,
	index,
	lastSet,
	fallback,
	current = false,
	onOptions,
}: {
	entry: SetState;
	index: number;
	lastSet: WorkoutSet | undefined;
	fallback: { weight: number | null; reps: number | null; seconds: number | null } | undefined;
	current?: boolean;
	onOptions: (opener: HTMLElement | undefined) => void;
} = $props();

const w = $derived(i18n.messages.workout);
const setNumber = $derived(index + 1);
const isDone = $derived(entry.confirmedDoneAt !== null);

// What marking the set done would take. An empty field of a done set stands for nothing.
const offered = $derived(entry.keepsNumbers ? undefined : fallback);
const weightPlaceholder = $derived(
	offered?.weight !== null && offered?.weight !== undefined
		? formatWeight(offered.weight, i18n.language)
		: '—',
);
const repsPlaceholder = $derived(
	offered?.reps !== null && offered?.reps !== undefined ? String(offered.reps) : '—',
);
const timePlaceholder = $derived(
	offered?.seconds !== null && offered?.seconds !== undefined ? splitTime(offered.seconds) : null,
);

// Once one half is typed the other counts as zero, so that is what it shows.
const minutesPlaceholder = $derived.by(() => {
	if (!entry.keepsNumbers && entry.secondsText.trim()) return '0';
	return timePlaceholder ? timePlaceholder.minutes || '0' : '—';
});
const secondsPlaceholder = $derived.by(() => {
	if (!entry.keepsNumbers && entry.minutesText.trim()) return '00';
	return timePlaceholder ? timePlaceholder.seconds : '—';
});

const lastText = $derived.by(() => {
	if (!lastSet) return '';
	if (entry.kind === 'weight' && lastSet.weight !== null && lastSet.reps !== null) {
		return `${formatWeight(lastSet.weight, i18n.language)} × ${lastSet.reps}`;
	}
	if (entry.kind === 'reps' && lastSet.reps !== null) {
		return String(lastSet.reps);
	}
	if (entry.kind === 'time' && lastSet.seconds !== null) {
		return formatTime(lastSet.seconds);
	}
	return '';
});

const errorText = $derived(
	entry.error === 'fillFirst' ? w.fillFirst : entry.error === 'saveFailed' ? w.saveFailed : '',
);

const uid = $props.id();
const weightId = `${uid}-w`;
const repsId = `${uid}-r`;
const minId = `${uid}-m`;
const secId = `${uid}-s`;

let rowEl = $state<HTMLFieldSetElement | undefined>(undefined);
let weightEl = $state<HTMLInputElement | undefined>(undefined);
let repsEl = $state<HTMLInputElement | undefined>(undefined);
let minEl = $state<HTMLInputElement | undefined>(undefined);
let secEl = $state<HTMLInputElement | undefined>(undefined);
let triggerEl = $state<HTMLButtonElement | undefined>(undefined);

export function focusField(field: SetField | undefined): void {
	if (field === 'weight') weightEl?.focus();
	else if (field === 'reps') repsEl?.focus();
	else if (field === 'minutes') minEl?.focus();
	else if (field === 'seconds') secEl?.focus();
}

export function element(): HTMLElement | undefined {
	return rowEl;
}

function handleToggleDone(): void {
	const result = workoutStore.toggleDone(entry, index);
	if (result.focusField) focusField(result.focusField);
}

function handleBlur(event: FocusEvent): void {
	// Still the active element: it is the window that was left, not the field.
	if (document.activeElement === event.currentTarget) return;
	// Minutes and seconds are one number, so going between them is not leaving.
	const next = event.relatedTarget;
	if (next && (next === minEl || next === secEl)) return;
	workoutStore.leaveNumbers(entry);
}

// A field can go without a blur, as when another screen is opened while it has the focus.
// Not when the page itself goes, by reload or closing: the set keeps its old numbers then.
beforeNavigate(({ type }) => {
	if (type !== 'leave') workoutStore.leaveNumbers(entry);
});
// And a row that comes back, as after Undo, has no field to leave.
onMount(() => workoutStore.leaveNumbers(entry));

export function focusOptions(): void {
	triggerEl?.focus();
}
</script>

<fieldset
	bind:this={rowEl}
	aria-current={current ? 'step' : undefined}
	class="set-row flex flex-col gap-1 {isDone ? 'is-done' : ''}"
>
	<legend class="sr-only">{w.set(setNumber)}</legend>

	{#if lastText}
		<div class="pl-[3.375rem] text-xs leading-4 text-ink-2">
			{w.last} {lastText}
		</div>
	{/if}

	<div
		class="grid items-center gap-1.5 {entry.kind === 'reps'
			? 'grid-cols-[3rem_1fr_3rem]'
			: entry.kind === 'weight'
				? 'grid-cols-[3rem_1.6fr_1fr_3rem]'
				: 'grid-cols-[3rem_1fr_1fr_3rem]'}"
	>
		<button
			bind:this={triggerEl}
			type="button"
			aria-label={w.setOptions(setNumber)}
			aria-haspopup="dialog"
			onclick={() => onOptions(triggerEl)}
			class="set-num flat pressable inline-flex size-12 items-center justify-center rounded-control text-base font-bold text-ink select-none"
		>
			{setNumber}
		</button>

		{#if entry.kind === 'weight'}
			<div class="min-w-0">
				<label for={weightId} class="sr-only">{w.fields.weight}</label>
				<input
					bind:this={weightEl}
					id={weightId}
					type="text"
					inputmode="decimal"
					value={entry.weightText}
					placeholder={weightPlaceholder}
					oninput={(event) => workoutStore.updateField(entry, 'weight', event.currentTarget.value)}
					onblur={handleBlur}
					class="set-input h-12 w-full min-w-0 rounded-control border border-line-control bg-surface px-1 text-center text-2xl font-semibold tabular-nums text-ink placeholder:font-normal placeholder:text-ink-2"
				>
			</div>
			<div class="min-w-0">
				<label for={repsId} class="sr-only">{w.fields.reps}</label>
				<input
					bind:this={repsEl}
					id={repsId}
					type="text"
					inputmode="numeric"
					value={entry.repsText}
					placeholder={repsPlaceholder}
					oninput={(event) => workoutStore.updateField(entry, 'reps', event.currentTarget.value)}
					onblur={handleBlur}
					class="set-input h-12 w-full min-w-0 rounded-control border border-line-control bg-surface px-1 text-center text-2xl font-semibold tabular-nums text-ink placeholder:font-normal placeholder:text-ink-2"
				>
			</div>
		{:else if entry.kind === 'reps'}
			<div class="min-w-0">
				<label for={repsId} class="sr-only">{w.fields.reps}</label>
				<input
					bind:this={repsEl}
					id={repsId}
					type="text"
					inputmode="numeric"
					value={entry.repsText}
					placeholder={repsPlaceholder}
					oninput={(event) => workoutStore.updateField(entry, 'reps', event.currentTarget.value)}
					onblur={handleBlur}
					class="set-input h-12 w-full min-w-0 rounded-control border border-line-control bg-surface px-1 text-center text-2xl font-semibold tabular-nums text-ink placeholder:font-normal placeholder:text-ink-2"
				>
			</div>
		{:else}
			<div class="min-w-0">
				<label for={minId} class="sr-only">{w.fields.minutes}</label>
				<input
					bind:this={minEl}
					id={minId}
					type="text"
					inputmode="numeric"
					value={entry.minutesText}
					placeholder={minutesPlaceholder}
					oninput={(event) => workoutStore.updateField(entry, 'minutes', event.currentTarget.value)}
					onblur={handleBlur}
					class="set-input h-12 w-full min-w-0 rounded-control border border-line-control bg-surface px-1 text-center text-2xl font-semibold tabular-nums text-ink placeholder:font-normal placeholder:text-ink-2"
				>
			</div>
			<div class="min-w-0">
				<label for={secId} class="sr-only">{w.fields.seconds}</label>
				<input
					bind:this={secEl}
					id={secId}
					type="text"
					inputmode="numeric"
					value={entry.secondsText}
					placeholder={secondsPlaceholder}
					oninput={(event) => workoutStore.updateField(entry, 'seconds', event.currentTarget.value)}
					onblur={handleBlur}
					class="set-input h-12 w-full min-w-0 rounded-control border border-line-control bg-surface px-1 text-center text-2xl font-semibold tabular-nums text-ink placeholder:font-normal placeholder:text-ink-2"
				>
			</div>
		{/if}

		<button
			type="button"
			aria-pressed={isDone}
			aria-label={w.done}
			onclick={handleToggleDone}
			class="done-btn pressable inline-flex size-12 shrink-0 items-center justify-center rounded-control border-2 border-line-control bg-surface text-ink-2 select-none"
		>
			<Icon name="check" class="size-6" />
		</button>
	</div>

	{#if errorText}
		<p role="alert" class="pl-[3.375rem] text-sm text-danger">{errorText}</p>
	{/if}
</fieldset>

<style>
.set-row {
	padding: 0.375rem 0;
	min-width: 0;
	position: relative;
	isolation: isolate;
}

/* In the light theme white like the fields beside it, with a soft shadow because it is pressed and not typed in. */
.set-num {
	--color-flat: var(--color-raised);
	--color-flat-press: var(--color-raised-press);
	--edge: 0 0 0 1px var(--color-raised-edge);
	--shadow: var(--edge), var(--lift);
}

/* The band of a done set is 6px larger than what the row holds, on every side, so its corner is the controls' + 6px. */
.set-row::before {
	position: absolute;
	z-index: -1;
	inset: 0 -0.375rem;
	border-radius: 1.125rem;
	background-color: var(--color-accent-soft);
	opacity: 0;
	transition-duration: 160ms;
	transition-property: opacity, bottom, border-radius;
	transition-timing-function: cubic-bezier(0.23, 1, 0.32, 1);
	content: "";
}

.set-row.is-done::before {
	opacity: 1;
}

/* Done sets in a row share one band, over the gap between them (gap-1 in ExerciseBlock). */
.set-row.is-done:has(+ :global(.is-done))::before {
	bottom: -0.25rem;
	border-bottom-left-radius: 0;
	border-bottom-right-radius: 0;
}

:global(.is-done) + .set-row.is-done::before {
	border-top-left-radius: 0;
	border-top-right-radius: 0;
}

.set-row[aria-current] .set-num {
	background-color: var(--color-primary);
	color: var(--color-on-primary);
}

.set-row[aria-current] .done-btn {
	border-color: var(--color-accent);
	color: var(--color-accent);
}

@media (forced-colors: active) {
	.set-row[aria-current] .set-num {
		background-color: Highlight;
		color: HighlightText;
		forced-color-adjust: none;
	}
}

.set-row.is-done .done-btn {
	background-color: var(--color-accent);
	border-color: var(--color-accent);
	color: var(--color-on-accent);
}

@media (hover: hover) and (pointer: fine) {
	.set-row:not(.is-done) .done-btn:hover {
		background-color: var(--color-fill);
	}
}
</style>
