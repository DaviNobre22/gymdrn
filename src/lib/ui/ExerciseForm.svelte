<script lang="ts">
import { tick, untrack } from 'svelte';
import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import type { CustomExercise, Kind, Unstamped } from '#lib/db/types.ts';
import { EQUIPMENT, MUSCLES } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Choice, { type ChoiceOption } from '#lib/ui/Choice.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Select from '#lib/ui/Select.svelte';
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
	onSaved,
}: {
	title: string;
	backHref: string;
	backLabel: string;
	initial: InitialValues;
	/** What else saving has to do. Resolves to false when that failed. */
	onSaved?: (exercise: Unstamped<CustomExercise>) => Promise<boolean>;
} = $props();

const form = $derived(i18n.exercises.form);
const muscleNames = $derived(i18n.exercises.muscleNames);
const equipmentNames = $derived(i18n.exercises.equipmentNames);

const collator = $derived(new Intl.Collator(i18n.language, { sensitivity: 'base' }));
const sortedMuscles = $derived(
	[...MUSCLES].sort((a, b) => collator.compare(muscleNames[a], muscleNames[b])),
);
const muscleOptions = $derived(
	sortedMuscles.map((value) => ({ value, label: muscleNames[value] })),
);
const secondaryOptions = $derived(sortedMuscles.filter((m) => m !== primaryMuscle));
const equipmentOptions = $derived(
	[...EQUIPMENT]
		.sort((a, b) => collator.compare(equipmentNames[a], equipmentNames[b]))
		.map((value) => ({ value, label: equipmentNames[value] })),
);
const kindOptions = $derived<readonly ChoiceOption<Kind>[]>([
	{ value: 'weight', label: form.kinds.weight },
	{ value: 'reps', label: form.kinds.reps },
	{ value: 'time', label: form.kinds.time },
]);

let name = $state(untrack(() => initial.name));
let kind = $state<Kind>(untrack(() => initial.kind));
let equipment = $state(untrack(() => initial.equipment));
let primaryMuscle = $state(untrack(() => initial.primaryMuscle));
let secondaryMuscles = $state<string[]>(untrack(() => [...initial.secondaryMuscles]));
let notes = $state(untrack(() => initial.notes));
const formId = untrack(() => initial.id ?? newId());

$effect(() => {
	const current = primaryMuscle;
	if (!current) return;
	const existing = untrack(() => secondaryMuscles);
	if (existing.includes(current)) {
		secondaryMuscles = existing.filter((item) => item !== current);
	}
});

let nameError = $state(false);
let failure = $state<'save' | 'add' | null>(null);
let saving = $state(false);
let nameInput = $state<HTMLInputElement | undefined>(undefined);
let saveArea = $state<HTMLDivElement | undefined>(undefined);

const uid = $props.id();
const nameId = `${uid}-name`;
const nameErrorId = `${uid}-name-error`;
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
		failure = null;
		nameInput?.focus();
		return;
	}

	nameError = false;
	failure = null;
	saving = true;

	const primaryList = primaryMuscle ? [primaryMuscle] : [];
	const secondaryList = $state
		.snapshot(secondaryMuscles)
		.filter((muscle) => muscle !== primaryMuscle);

	const record: Unstamped<CustomExercise> = {
		id: formId,
		name: trimmedName,
		kind: $state.snapshot(kind),
		equipment: equipment || null,
		primaryMuscles: primaryList,
		secondaryMuscles: secondaryList,
		notes: notes.trim(),
	};

	try {
		const db = await database();
		await db.save({ customExercises: [record] });
	} catch {
		await fail('save');
		return;
	}
	if (!onSaved) {
		await goto(`/exercises/${encodeURIComponent(formId)}`, { replaceState: true });
	} else if (!(await onSaved(record))) {
		await fail('add');
	}
}

/** Says what went wrong, on screen, and lets Save be tried again. */
async function fail(what: 'save' | 'add'): Promise<void> {
	failure = what;
	saving = false;
	await tick();
	saveArea?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}
</script>

<Screen {title} back={{ href: backHref, label: backLabel }}>
	<form class="flex flex-col gap-6" novalidate onsubmit={handleSubmit}>
		<div class="flex flex-col gap-2">
			<label for={nameId} class="text-sm font-semibold text-ink">{form.name}</label>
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
				class="field"
			>
			{#if nameError}
				<p id={nameErrorId} class="text-sm text-danger">{form.nameMissing}</p>
			{/if}
		</div>

		<Choice label={form.kind} options={kindOptions} bind:value={kind} />

		<Select
			label={form.equipment}
			bind:value={equipment}
			options={equipmentOptions}
			emptyLabel={form.noEquipment}
		/>

		<Select
			label={form.mainMuscle}
			bind:value={primaryMuscle}
			options={muscleOptions}
			emptyLabel={form.noMuscle}
		/>

		<fieldset class="flex flex-col gap-2">
			<legend class="mb-2 text-sm font-semibold text-ink">{form.otherMuscles}</legend>
			<div class="flex flex-wrap gap-2">
				{#each secondaryOptions as muscle (muscle)}
					<label class="chip pressable">
						<input
							type="checkbox"
							class="sr-only scroll-my-12"
							checked={secondaryMuscles.includes(muscle)}
							onchange={() => toggleSecondary(muscle)}
						>
						<span>{muscleNames[muscle]}</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="flex flex-col gap-2">
			<label for={notesId} class="text-sm font-semibold text-ink">{form.notes}</label>
			<textarea id={notesId} rows="3" bind:value={notes} class="field py-2"></textarea>
		</div>

		<div bind:this={saveArea} class="flex flex-col gap-3">
			{#if failure}
				<p
					role="alert"
					class="rounded-control border border-danger px-4 py-3 text-base text-danger"
				>
					{failure === 'save' ? form.failed : i18n.messages.workout.addFailed}
				</p>
			{/if}
			<Button type="submit" disabled={saving} class="w-full">{form.save}</Button>
		</div>
	</form>
</Screen>

<style>
@media (hover: hover) and (pointer: fine) {
	.chip:not(:has(input:checked)):hover {
		background-color: color-mix(in srgb, var(--color-ink) 6%, var(--color-fill));
	}
}
</style>
