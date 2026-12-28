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
	onRemove,
}: {
	entry: SetState;
	index: number;
	lastSet: WorkoutSet | undefined;
	fallback: { weight: number | null; reps: number | null; seconds: number | null } | undefined;
	onRemove: () => void;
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
const menuId = `${uid}-menu`;

let weightEl = $state<HTMLInputElement | undefined>(undefined);
let repsEl = $state<HTMLInputElement | undefined>(undefined);
let minEl = $state<HTMLInputElement | undefined>(undefined);
let secEl = $state<HTMLInputElement | undefined>(undefined);
let triggerEl = $state<HTMLButtonElement | undefined>(undefined);
let menuEl = $state<HTMLDivElement | undefined>(undefined);

function focusField(field: SetField | undefined): void {
	if (field === 'weight') weightEl?.focus();
	else if (field === 'reps') repsEl?.focus();
	else if (field === 'minutes') minEl?.focus();
	else if (field === 'seconds') secEl?.focus();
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

function positionMenu(): void {
	if (!triggerEl || !menuEl) return;
	const rect = triggerEl.getBoundingClientRect();
	const nav = document.querySelector('nav');
	const bottomLimit = (nav?.getBoundingClientRect().top ?? window.innerHeight) - 8;
	const menuRect = menuEl.getBoundingClientRect();
	const width = menuRect.width || 180;
	const height = menuRect.height || 56;

	const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
	const belowTop = rect.bottom + 4;
	const top = belowTop + height <= bottomLimit ? belowTop : Math.max(8, rect.top - height - 4);

	menuEl.style.left = `${left}px`;
	menuEl.style.top = `${top}px`;
}

function openMenu(): void {
	if (!menuEl) return;
	menuEl.showPopover();
	positionMenu();
	menuEl.querySelector<HTMLButtonElement>('button')?.focus();
}

function handleRemove(): void {
	menuEl?.hidePopover();
	onRemove();
}

export function focusOptions(): void {
	triggerEl?.focus();
}
</script>

<fieldset class="set-row flex flex-col gap-1 rounded-control {isDone ? 'is-done' : ''}">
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
			aria-haspopup="menu"
			popovertarget={menuId}
			onclick={(event) => {
				event.preventDefault();
				if (menuEl?.matches(':popover-open')) menuEl.hidePopover();
				else openMenu();
			}}
			class="set-num pressable inline-flex size-12 items-center justify-center rounded-control border border-line bg-fill text-base font-bold text-ink select-none"
		>
			{setNumber}
		</button>

		<div
			bind:this={menuEl}
			id={menuId}
			popover="auto"
			ontoggle={(event) => {
				if (event.newState === 'open') positionMenu();
			}}
			class="menu-popover m-0 min-w-44 rounded-control border border-line bg-surface p-1 shadow-lg"
		>
			<button
				type="button"
				onclick={handleRemove}
				class="menu-item pressable flex min-h-12 w-full items-center rounded-chip px-3 text-left text-base font-medium text-danger select-none"
			>
				{w.removeSet}
			</button>
		</div>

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
			class="done-btn pressable inline-flex size-12 shrink-0 items-center justify-center rounded-control border-2 select-none {isDone
				? 'done-checked'
				: 'border-line-control bg-surface text-ink-2'}"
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
	border: 0;
	margin: 0;
	padding: 0.375rem 0;
	min-width: 0;
}

.set-row.is-done {
	background-color: var(--color-accent-soft);
}

.done-checked {
	background-color: var(--color-accent);
	border-color: var(--color-accent);
	color: var(--color-on-accent);
}

.menu-popover {
	position: fixed;
	inset: auto;
}

@media (hover: hover) and (pointer: fine) {
	.set-num:hover {
		background-color: color-mix(in srgb, var(--color-ink) 6%, var(--color-fill));
	}

	.menu-item:hover {
		background-color: var(--color-fill);
	}

	.done-btn:not(.done-checked):hover {
		background-color: var(--color-fill);
	}
}
</style>
