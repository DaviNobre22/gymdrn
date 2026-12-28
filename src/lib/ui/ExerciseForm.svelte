<script lang="ts">
import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import type { Kind } from '#lib/db/types.ts';
import { EQUIPMENT, MUSCLES } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Choice, { type ChoiceOption } from '#lib/ui/Choice.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import { goto } from '$app/navigation';

interface InitialValues {
	id?: string;
	name: string;
	kind: Kind;
	equipment: string;
	primaryMuscle: string;
	secondaryMuscles: string[];
	notes: string;
}

let {
	title,
	backHref,
	backLabel,
	initial,
}: {
	title: string;
	backHref: string;
	backLabel: string;
	initial: InitialValues;
} = $props();

const form = $derived(i18n.messages.exercises.form);
const muscleNames = $derived(i18n.messages.exercises.muscleNames);
const equipmentNames = $derived(i18n.messages.exercises.equipmentNames);

const collator = $derived(new Intl.Collator(i18n.language, { sensitivity: 'base' }));
const sortedMuscles = $derived(
	[...MUSCLES].sort((a, b) => collator.compare(muscleNames[a], muscleNames[b])),
);
const sortedEquipment = $derived(
	[...EQUIPMENT].sort((a, b) => collator.compare(equipmentNames[a], equipmentNames[b])),
);
const kindOptions = $derived<readonly ChoiceOption<Kind>[]>([
	{ value: 'weight', label: form.kinds.weight },
	{ value: 'reps', label: form.kinds.reps },
	{ value: 'time', label: form.kinds.time },
]);

let name = $state('');
let kind = $state<Kind>('weight');
let equipment = $state('');
let primaryMuscle = $state('');
let secondaryMuscles = $state<string[]>([]);
let notes = $state('');
let initialized = $state(false);

$effect.pre(() => {
	if (initialized) return;
	initialized = true;
	name = initial.name;
	kind = initial.kind;
	equipment = initial.equipment;
	primaryMuscle = initial.primaryMuscle;
	secondaryMuscles = [...initial.secondaryMuscles];
	notes = initial.notes;
});

let nameError = $state(false);
let saveFailed = $state(false);
let saving = $state(false);
let nameInput = $state<HTMLInputElement | undefined>(undefined);

const uid = $props.id();
const nameId = `${uid}-name`;
const nameErrorId = `${uid}-name-error`;
const equipmentId = `${uid}-equipment`;
const primaryId = `${uid}-primary`;
const notesId = `${uid}-notes`;

function toggleSecondary(muscle: string) {
	if (secondaryMuscles.includes(muscle)) {
		secondaryMuscles = secondaryMuscles.filter((item) => item !== muscle);
	} else {
		secondaryMuscles = [...secondaryMuscles, muscle];
	}
}

async function handleSubmit(event: SubmitEvent) {
	event.preventDefault();
	if (saving) return;

	const trimmedName = name.trim();
	if (!trimmedName) {
		nameError = true;
		saveFailed = false;
		nameInput?.focus();
		return;
	}

	nameError = false;
	saveFailed = false;
	saving = true;

	const id = initial.id ?? newId();
	const primaryList = primaryMuscle ? [primaryMuscle] : [];
	const secondaryList = $state
		.snapshot(secondaryMuscles)
		.filter((muscle) => muscle !== primaryMuscle);

	try {
		const db = await database();
		await db.save({
			customExercises: [
				{
					id,
					name: trimmedName,
					kind: $state.snapshot(kind),
					equipment: equipment || null,
					primaryMuscles: primaryList,
					secondaryMuscles: secondaryList,
					notes: notes.trim(),
				},
			],
		});
		await goto(`/exercises/${encodeURIComponent(id)}`, { replaceState: true });
	} catch {
		saveFailed = true;
	} finally {
		saving = false;
	}
}
</script>

<Screen {title}>
	<a
		href={backHref}
		class="pressable -mt-2 inline-flex min-h-12 w-fit items-center gap-1 rounded-lg pr-3 text-base font-medium text-action select-none"
	>
		<Icon name="back" class="size-5" />
		<span>{backLabel}</span>
	</a>

	<form class="flex flex-col gap-6" novalidate onsubmit={handleSubmit}>
		{#if saveFailed}
			<p role="alert" class="rounded-lg border border-danger px-4 py-3 text-base text-danger">
				{form.failed}
			</p>
		{/if}

		<div class="flex flex-col gap-2">
			<label for={nameId} class="text-sm font-semibold text-text">{form.name}</label>
			<input
				bind:this={nameInput}
				id={nameId}
				type="text"
				bind:value={name}
				aria-invalid={nameError ? 'true' : undefined}
				aria-describedby={nameError ? nameErrorId : undefined}
				oninput={() => {
					if (nameError && name.trim()) nameError = false;
				}}
				class="min-h-12 w-full rounded-lg border bg-surface px-3 text-base text-text {nameError
					? 'border-danger'
					: 'border-line'}"
			>
			{#if nameError}
				<p id={nameErrorId} class="text-sm text-danger">{form.nameMissing}</p>
			{/if}
		</div>

		<Choice label={form.kind} options={kindOptions} bind:value={kind} />

		<div class="flex flex-col gap-2">
			<label for={equipmentId} class="text-sm font-semibold text-text">{form.equipment}</label>
			<select
				id={equipmentId}
				bind:value={equipment}
				class="min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-base text-text"
			>
				<option value="">{form.noEquipment}</option>
				{#each sortedEquipment as item (item)}
					<option value={item}>{equipmentNames[item]}</option>
				{/each}
			</select>
		</div>

		<div class="flex flex-col gap-2">
			<label for={primaryId} class="text-sm font-semibold text-text">{form.mainMuscle}</label>
			<select
				id={primaryId}
				bind:value={primaryMuscle}
				class="min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-base text-text"
			>
				<option value="">{form.noMuscle}</option>
				{#each sortedMuscles as muscle (muscle)}
					<option value={muscle}>{muscleNames[muscle]}</option>
				{/each}
			</select>
		</div>

		<fieldset class="flex flex-col gap-2">
			<legend class="mb-2 text-sm font-semibold text-text">{form.otherMuscles}</legend>
			<div class="flex flex-wrap gap-2">
				{#each sortedMuscles as muscle (muscle)}
					<label
						class="chip pressable inline-flex min-h-12 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface px-3 text-base text-text select-none"
					>
						<input
							type="checkbox"
							class="sr-only"
							checked={secondaryMuscles.includes(muscle)}
							onchange={() => toggleSecondary(muscle)}
						>
						<span>{muscleNames[muscle]}</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="flex flex-col gap-2">
			<label for={notesId} class="text-sm font-semibold text-text">{form.notes}</label>
			<textarea
				id={notesId}
				rows="3"
				bind:value={notes}
				class="w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-text"
			></textarea>
		</div>

		<Button type="submit" disabled={saving} class="w-full">{form.save}</Button>
	</form>
</Screen>

<style>
.chip:has(input:checked) {
	background-color: var(--color-action);
	border-color: var(--color-action);
	color: var(--color-on-action);
	font-weight: 600;
}

.chip:has(input:focus-visible) {
	outline: 2px solid var(--color-action);
	outline-offset: 2px;
}

@media (hover: hover) and (pointer: fine) {
	.chip:not(:has(input:checked)):hover {
		background-color: color-mix(in srgb, var(--color-text) 6%, var(--color-surface));
	}
}
</style>
