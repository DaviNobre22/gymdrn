<script lang="ts">
import { tick } from 'svelte';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import FoodFields from './FoodFields.svelte';
import type { DietMeal, Food } from './food.ts';
import type { foodFormat } from './format.ts';

let {
	text,
	format,
	onsave,
	onremove,
}: {
	text: NutritionMessages;
	format: ReturnType<typeof foodFormat>;
	onsave: (mealId: string, food: Food) => void;
	onremove: (mealId: string, food: Food) => void;
} = $props();

let sheet = $state<Sheet>();
let fields = $state<FoodFields>();
let meal = $state.raw<DietMeal | null>(null);
let food = $state.raw<Food | null>(null);
let added = $state('');

export async function open(
	inMeal: DietMeal,
	which: Food | null,
	opener: HTMLElement,
): Promise<void> {
	meal = inMeal;
	food = which;
	added = '';
	sheet?.open(opener);
	await tick();
	fields?.fill(which);
	if (!which) fields?.focus();
}

function save(another: boolean): void {
	// "Done" after adding the last one leaves an empty form behind.
	if (!another && added && fields?.isBlank()) {
		sheet?.dismiss();
		return;
	}
	const next = fields?.read();
	if (!next || !meal) return;
	onsave(meal.id, next);
	if (!another) {
		sheet?.dismiss();
		return;
	}
	added = text.foodAdded(next.name);
	fields?.fill(null);
	fields?.focus();
}
</script>

<Sheet bind:this={sheet} title={food ? food.name : text.newFood(meal?.name ?? '')}>
	<form
		class="flex flex-col gap-5"
		novalidate
		onsubmit={(event) => {
			event.preventDefault();
			save(false);
		}}
	>
		<FoodFields bind:this={fields} {text} {format} />
		<p role="status" class={added ? 'text-sm text-ink-2' : 'sr-only'}>{added}</p>
		<div class="flex flex-col gap-2">
			<Button type="submit" class="w-full">{food ? text.saveFood : text.addFood}</Button>
			{#if food}
				<Button
					variant="danger"
					class="w-full"
					onclick={() => {
						if (meal && food) onremove(meal.id, food);
						sheet?.close();
					}}
				>
					{text.removeFood}
				</Button>
			{:else}
				<Button variant="quiet" class="w-full" onclick={() => save(true)}>{text.addAnother}</Button>
			{/if}
		</div>
	</form>
</Sheet>
