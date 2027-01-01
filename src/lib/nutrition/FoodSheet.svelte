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
	/** False when it couldn't be saved: the sheet stays, with what was typed. */
	onsave: (mealId: string, food: Food) => Promise<boolean>;
	onremove: (mealId: string, food: Food) => Promise<boolean>;
} = $props();

let sheet = $state<Sheet>();
let fields = $state<FoodFields>();
let meal = $state.raw<DietMeal | null>(null);
let food = $state.raw<Food | null>(null);
let added = $state('');
let busy = $state(false);
let failed = $state(false);

export async function open(
	inMeal: DietMeal,
	which: Food | null,
	opener: HTMLElement,
): Promise<void> {
	meal = inMeal;
	food = which;
	added = '';
	failed = false;
	sheet?.open(opener);
	await tick();
	fields?.fill(which);
	if (!which) fields?.focus();
}

async function run(action: Promise<boolean>): Promise<boolean> {
	busy = true;
	failed = !(await action);
	busy = false;
	return !failed;
}

async function remove(): Promise<void> {
	if (busy || !meal || !food) return;
	if (await run(onremove(meal.id, food))) sheet?.close();
}

async function save(another: boolean): Promise<void> {
	if (busy) return;
	// "Done" after adding the last one leaves an empty form behind.
	if (!another && added && fields?.isBlank()) {
		sheet?.dismiss();
		return;
	}
	const next = fields?.read();
	if (!next || !meal) return;
	if (!(await run(onsave(meal.id, next)))) return;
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
		{#if failed}
			<p role="alert" class="text-sm text-danger">{text.saveFailed}</p>
		{/if}
		<div class="flex flex-col gap-2">
			<Button type="submit" class="w-full">{food ? text.saveFood : text.addFood}</Button>
			{#if food}
				<Button variant="danger" class="w-full" onclick={remove}>
					{text.removeFood}
				</Button>
			{:else}
				<Button variant="quiet" class="w-full" onclick={() => save(true)}>{text.addAnother}</Button>
			{/if}
		</div>
	</form>
</Sheet>
