<script lang="ts">
import type { WorkoutSet } from '#lib/db/types.ts';
import type { Result } from '#lib/history/past-workout.svelte.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { formatWeight, parseReps, parseTime, parseWeight, splitTime } from '#lib/workout/values.ts';

type Numbers = Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>;

let {
	allowEmpty = false,
	setCount = 1,
	onSave,
	onSaveAll,
	onRemove,
	onDone,
}: {
	/** When true, empty fields save as `null` ("like last time"). */
	allowEmpty?: boolean;
	setCount?: number;
	onSave: (setId: string, numbers: Numbers) => Promise<Result>;
	onSaveAll?: (numbers: Numbers) => Promise<Result>;
	onRemove: (setId: string) => Promise<Result>;
	onDone?: (action: 'save' | 'remove', result: Result, setId: string) => void | Promise<void>;
} = $props();

const h = $derived(i18n.messages.history);
const w = $derived(i18n.messages.workout);

const uid = $props.id();
const weightId = `${uid}-weight`;
const repsId = `${uid}-reps`;
const minutesId = `${uid}-minutes`;
const secondsId = `${uid}-seconds`;

let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let target = $state.raw<{ id: string; kind: WorkoutSet['kind']; title: string } | null>(null);
let weightText = $state('');
let repsText = $state('');
let minutesText = $state('');
let secondsText = $state('');
let error = $state<'invalid' | 'failed' | null>(null);
let busy = $state(false);
let applyAll = $state(false);
let invalidField = $state<'weight' | 'reps' | 'minutes' | 'seconds' | null>(null);
const showApplyAll = $derived(Boolean(onSaveAll) && setCount > 1);

let weightEl = $state<HTMLInputElement | undefined>(undefined);
let repsEl = $state<HTMLInputElement | undefined>(undefined);
let minutesEl = $state<HTMLInputElement | undefined>(undefined);
let secondsEl = $state<HTMLInputElement | undefined>(undefined);

export function open(
	set: Pick<WorkoutSet, 'id' | 'kind' | 'weight' | 'reps' | 'seconds'>,
	number: number,
	exerciseName: string,
	opener?: HTMLElement | null,
): void {
	target = {
		id: set.id,
		kind: set.kind,
		title: `${w.set(number)} · ${exerciseName}`,
	};
	weightText = set.weight === null ? '' : formatWeight(set.weight, i18n.language);
	repsText = set.reps === null ? '' : String(set.reps);
	if (set.seconds === null) {
		minutesText = '';
		secondsText = '';
	} else {
		const parts = splitTime(set.seconds);
		minutesText = parts.minutes;
		secondsText = parts.seconds;
	}
	error = null;
	invalidField = null;
	busy = false;
	applyAll = false;
	sheet?.open(opener);
}

export function close(): void {
	busy = false;
	sheet?.close();
}

function focusInvalid(field: 'weight' | 'reps' | 'minutes' | 'seconds'): void {
	invalidField = field;
	if (field === 'weight') weightEl?.focus();
	else if (field === 'reps') repsEl?.focus();
	else if (field === 'minutes') minutesEl?.focus();
	else secondsEl?.focus();
}

/** What it said is no longer about what is in the fields. */
function clearProblem(): void {
	error = null;
	invalidField = null;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
async function handleSubmit(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (busy || !target) return;

	let numbers: Numbers;
	if (target.kind === 'time') {
		const seconds = parseTime(minutesText, secondsText);
		if (seconds === undefined || (!allowEmpty && seconds === null)) {
			error = 'invalid';
			const min = minutesText.trim();
			const first =
				min !== '' && !/^\d+$/.test(min)
					? 'minutes'
					: secondsText.trim() !== '' && !/^\d+$/.test(secondsText.trim())
						? 'seconds'
						: 'minutes';
			focusInvalid(first);
			return;
		}
		numbers = { weight: null, reps: null, seconds };
	} else if (target.kind === 'reps') {
		const reps = parseReps(repsText);
		if (reps === undefined || (!allowEmpty && reps === null)) {
			error = 'invalid';
			focusInvalid('reps');
			return;
		}
		numbers = { weight: null, reps, seconds: null };
	} else {
		const weight = parseWeight(weightText);
		const reps = parseReps(repsText);
		if (weight === undefined || (!allowEmpty && weight === null)) {
			error = 'invalid';
			focusInvalid('weight');
			return;
		}
		if (reps === undefined || (!allowEmpty && reps === null)) {
			error = 'invalid';
			focusInvalid('reps');
			return;
		}
		numbers = { weight, reps, seconds: null };
	}

	busy = true;
	error = null;
	invalidField = null;
	const setId = target.id;
	const result =
		applyAll && showApplyAll && onSaveAll ? await onSaveAll(numbers) : await onSave(setId, numbers);
	busy = false;
	if (result === 'saved' || result === 'changed') {
		sheet?.close();
		await onDone?.('save', result, setId);
	} else {
		error = 'failed';
	}
}

async function handleRemove(): Promise<void> {
	if (busy || !target) return;
	busy = true;
	error = null;
	const setId = target.id;
	const result = await onRemove(setId);
	busy = false;
	if (result === 'saved' || result === 'changed') {
		sheet?.close();
		await onDone?.('remove', result, setId);
	} else {
		error = 'failed';
	}
}
</script>

<Sheet bind:this={sheet} title={target?.title ?? ''} locked={busy}>
	{#if target}
		<form class="flex flex-col gap-4" onsubmit={handleSubmit} novalidate>
			{#if allowEmpty}
				<p class="-mt-2 text-sm text-ink-2">{i18n.messages.routines.sheetHint}</p>
			{/if}
			{#if target.kind === 'weight'}
				<div class="grid grid-cols-2 gap-3">
					<div class="flex flex-col gap-2">
						<label for={weightId} class="text-sm font-semibold text-ink">{w.fields.weight}</label>
						<input
							bind:this={weightEl}
							id={weightId}
							type="text"
							inputmode="decimal"
							autocomplete="off"
							bind:value={weightText}
							readonly={busy}
							oninput={clearProblem}
							aria-invalid={invalidField === 'weight' ? 'true' : undefined}
							class="field"
						>
					</div>
					<div class="flex flex-col gap-2">
						<label for={repsId} class="text-sm font-semibold text-ink">{w.fields.reps}</label>
						<input
							bind:this={repsEl}
							id={repsId}
							type="text"
							inputmode="numeric"
							autocomplete="off"
							bind:value={repsText}
							readonly={busy}
							oninput={clearProblem}
							aria-invalid={invalidField === 'reps' ? 'true' : undefined}
							class="field"
						>
					</div>
				</div>
			{:else if target.kind === 'reps'}
				<div class="flex flex-col gap-2">
					<label for={repsId} class="text-sm font-semibold text-ink">{w.fields.reps}</label>
					<input
						bind:this={repsEl}
						id={repsId}
						type="text"
						inputmode="numeric"
						autocomplete="off"
						bind:value={repsText}
						readonly={busy}
						oninput={clearProblem}
						aria-invalid={invalidField === 'reps' ? 'true' : undefined}
						class="field"
					>
				</div>
			{:else}
				<div class="grid grid-cols-2 gap-3">
					<div class="flex flex-col gap-2">
						<label for={minutesId} class="text-sm font-semibold text-ink">{w.fields.minutes}</label>
						<input
							bind:this={minutesEl}
							id={minutesId}
							type="text"
							inputmode="numeric"
							autocomplete="off"
							bind:value={minutesText}
							readonly={busy}
							oninput={clearProblem}
							aria-invalid={invalidField === 'minutes' ? 'true' : undefined}
							class="field"
						>
					</div>
					<div class="flex flex-col gap-2">
						<label for={secondsId} class="text-sm font-semibold text-ink">{w.fields.seconds}</label>
						<input
							bind:this={secondsEl}
							id={secondsId}
							type="text"
							inputmode="numeric"
							autocomplete="off"
							bind:value={secondsText}
							readonly={busy}
							oninput={clearProblem}
							aria-invalid={invalidField === 'seconds' ? 'true' : undefined}
							class="field"
						>
					</div>
				</div>
			{/if}

			{#if showApplyAll}
				<button
					type="button"
					aria-pressed={applyAll}
					disabled={busy}
					onclick={() => (applyAll = !applyAll)}
					class="option pressable flex min-h-12 w-full items-center gap-3 rounded-control bg-fill px-3 py-2 text-left text-base font-[560] text-ink select-none"
				>
					<span
						aria-hidden="true"
						class={[
							'flex size-5 shrink-0 items-center justify-center rounded border transition-colors',
							applyAll ? 'border-primary bg-primary text-on-primary' : 'border-ink-2 bg-surface',
						]}
					>
						{#if applyAll}
							<Icon name="check" class="size-3.5" />
						{/if}
					</span>
					<span class="min-w-0 flex-1 wrap-anywhere">{i18n.messages.routines.applyAllSets}</span>
				</button>
			{/if}

			{#if error}
				<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
					{error === 'invalid' ? h.invalid : h.failed}
				</p>
			{/if}

			<div class="flex flex-col gap-2">
				<Button type="submit" disabled={busy} class="w-full">{h.save}</Button>
				<Button variant="danger" disabled={busy} onclick={handleRemove} class="w-full">
					{w.removeSet}
				</Button>
			</div>
		</form>
	{/if}
</Sheet>
