<script lang="ts">
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { type Food, inAmount } from './food.ts';
import type { foodFormat } from './format.ts';
import { readNumber } from './number.ts';

let { text, format }: { text: NutritionMessages; format: ReturnType<typeof foodFormat> } = $props();

const uid = $props.id();
let nameEl = $state<HTMLInputElement>();
let amountEl = $state<HTMLInputElement>();
let kcalEl = $state<HTMLInputElement>();
let proteinEl = $state<HTMLInputElement>();
let base = $state.raw<Food | null>(null);
let name = $state('');
let amount = $state('');
let unit = $state('g');
let kcal = $state('');
let protein = $state('');
let wrong = $state(false);

const amountWrong = $derived(!!amount.trim() && !readNumber(amount));
const kcalWrong = $derived(readNumber(kcal) === null);
const proteinWrong = $derived(!!protein.trim() && readNumber(protein) === null);

export function fill(food: Food | null): void {
	base = food;
	name = food?.name ?? '';
	amount = food && food.amount !== null ? format.typed(food.amount) : '';
	unit = food && food.amount !== null ? food.unit : 'g';
	kcal = food ? format.typed(food.kcal) : '';
	protein = food ? format.typed(food.protein) : '';
	wrong = false;
}

export function focus(): void {
	nameEl?.focus();
}

/** Nothing typed yet. */
export function isBlank(): boolean {
	return ![name, amount, kcal, protein].some((value) => value.trim());
}

/** The food as typed, or null after showing what is missing. */
export function read(): Food | null {
	wrong = true;
	const firstWrong =
		(!name.trim() && nameEl) ||
		(amountWrong && amountEl) ||
		(kcalWrong && kcalEl) ||
		(proteinWrong && proteinEl);
	if (firstWrong) {
		firstWrong.focus();
		return null;
	}
	const measured = readNumber(amount);
	return {
		id: base?.id ?? crypto.randomUUID(),
		name: name.trim(),
		amount: measured,
		unit: measured === null ? '' : unit.trim(),
		kcal: readNumber(kcal) ?? 0,
		protein: readNumber(protein) ?? 0,
	};
}

function follow(): void {
	const next = readNumber(amount);
	if (!base?.amount || !next) return;
	const scaled = inAmount(base, next);
	kcal = format.typed(scaled.kcal);
	protein = format.typed(scaled.protein);
}
</script>

{#snippet field(key: string, label: string)}
	<label for={`${uid}-${key}`} class="text-sm font-semibold">{label}</label>
{/snippet}

<div class="flex flex-col gap-4">
	<div class="flex flex-col gap-2">
		{@render field('name', text.foodName)}
		<input
			bind:this={nameEl}
			id={`${uid}-name`}
			class="field"
			autocomplete="off"
			placeholder={text.foodNameHint}
			bind:value={name}
			aria-invalid={(wrong && !name.trim()) || undefined}
		>
	</div>
	<div class="grid grid-cols-2 gap-3">
		<div class="flex flex-col gap-2">
			{@render field('amount', text.foodAmount)}
			<input
				bind:this={amountEl}
				id={`${uid}-amount`}
				class="field"
				inputmode="decimal"
				autocomplete="off"
				placeholder="150"
				bind:value={amount}
				oninput={follow}
				aria-invalid={(wrong && amountWrong) || undefined}
				aria-describedby={base?.amount ? `${uid}-follow` : undefined}
			>
		</div>
		<div class="flex flex-col gap-2">
			{@render field('unit', text.foodUnit)}
			<input
				id={`${uid}-unit`}
				class="field"
				autocomplete="off"
				autocapitalize="off"
				placeholder={text.foodUnitHint}
				bind:value={unit}
			>
		</div>
		{#if base?.amount}
			<p id={`${uid}-follow`} class="hint -mt-2 text-sm text-ink-2">{text.amountFollows}</p>
		{/if}
		<div class="flex flex-col gap-2">
			{@render field('kcal', text.foodKcal)}
			<input
				bind:this={kcalEl}
				id={`${uid}-kcal`}
				class="field"
				inputmode="decimal"
				autocomplete="off"
				bind:value={kcal}
				aria-invalid={(wrong && kcalWrong) || undefined}
			>
		</div>
		<div class="flex flex-col gap-2">
			{@render field('protein', text.foodProtein)}
			<input
				bind:this={proteinEl}
				id={`${uid}-protein`}
				class="field"
				inputmode="decimal"
				autocomplete="off"
				bind:value={protein}
				aria-invalid={(wrong && proteinWrong) || undefined}
			>
		</div>
	</div>
	{#if wrong && (!name.trim() || amountWrong || kcalWrong || proteinWrong)}
		<p role="alert" class="text-sm text-danger">{text.foodMissing}</p>
	{/if}
</div>

<style>
/* Here and not as shared classes: those are all in the first load. */
.hint {
	grid-column: span 2;
}
</style>
