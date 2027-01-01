<script lang="ts">
import { tick } from 'svelte';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import type { DietMeal } from './food.ts';

let {
	text,
	onsave,
	onmove,
	onremove,
}: {
	text: NutritionMessages;
	/** No `id` is a new meal. */
	onsave: (id: string | null, name: string) => void;
	onmove: (id: string, by: -1 | 1) => void;
	onremove: (meal: DietMeal) => void;
} = $props();

const uid = $props.id();
let sheet = $state<Sheet>();
let nameEl = $state<HTMLInputElement>();
let meal = $state.raw<DietMeal | null>(null);
let first = $state(false);
let last = $state(false);
let name = $state('');
let wrong = $state(false);

export async function open(
	which: DietMeal | null,
	opener: HTMLElement,
	place = { first: true, last: true },
): Promise<void> {
	meal = which;
	({ first, last } = place);
	name = which?.name ?? '';
	wrong = false;
	sheet?.open(opener);
	if (which) return;
	await tick();
	nameEl?.focus();
}

function save(): void {
	if (!name.trim()) {
		wrong = true;
		nameEl?.focus();
		return;
	}
	onsave(meal?.id ?? null, name.trim());
	sheet?.dismiss();
}

function move(by: -1 | 1): void {
	if (!meal) return;
	onmove(meal.id, by);
	sheet?.dismiss();
}
</script>

<Sheet bind:this={sheet} title={meal?.name ?? text.addMeal}>
	<form
		class="flex flex-col gap-5"
		novalidate
		onsubmit={(event) => {
			event.preventDefault();
			save();
		}}
	>
		<div class="flex flex-col gap-2">
			<label for={`${uid}-name`} class="text-sm font-semibold">{text.mealName}</label>
			<input
				bind:this={nameEl}
				id={`${uid}-name`}
				class="field"
				autocomplete="off"
				placeholder={text.mealNameHint}
				bind:value={name}
				aria-invalid={(wrong && !name.trim()) || undefined}
			>
			{#if wrong && !name.trim()}
				<p role="alert" class="text-sm text-danger">{text.mealMissing}</p>
			{/if}
		</div>
		{#if meal && !(first && last)}
			<div class="grid grid-cols-2 gap-2">
				<Button variant="quiet" disabled={first} onclick={() => move(-1)}>{text.earlier}</Button>
				<Button variant="quiet" disabled={last} onclick={() => move(1)}>{text.later}</Button>
			</div>
		{/if}
		<div class="flex flex-col gap-2">
			<Button type="submit" class="w-full">{meal ? text.saveMeal : text.addMeal}</Button>
			{#if meal}
				<Button
					variant="danger"
					class="w-full"
					onclick={() => {
						if (meal) onremove(meal);
						sheet?.close();
					}}
				>
					{text.removeMeal}
				</Button>
			{/if}
		</div>
	</form>
</Sheet>
