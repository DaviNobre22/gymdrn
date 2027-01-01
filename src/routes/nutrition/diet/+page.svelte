<script lang="ts">
import { onDestroy } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import FoodSheet from '#lib/nutrition/FoodSheet.svelte';
import { type DietMeal, type Food, total } from '#lib/nutrition/food.ts';
import { foodFormat } from '#lib/nutrition/format.ts';
import MealOptionsSheet from '#lib/nutrition/MealOptionsSheet.svelte';
import { sampleDiet } from '#lib/nutrition/sample.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { messageTimer } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { page } from '$app/state';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const t = $derived(data.text);
const format = $derived(foodFormat(t, i18n.language));
const uid = $props.id();

// Made-up data until the diet is read from the phone. ?state=new shows a diet just made.
const fresh = page.url.searchParams.get('state') === 'new';
const sample = sampleDiet(i18n.language);
let name = $state(fresh ? '' : sample.name);
let meals = $state.raw<DietMeal[]>(
	fresh ? sample.meals.map((meal) => ({ ...meal, foods: [] })) : sample.meals,
);
let foodSheet = $state<FoodSheet>();
let mealSheet = $state<MealOptionsSheet>();
let news = $state.raw<{ text: string; undo: () => void } | null>(null);

const day = $derived(total(meals.flatMap((meal) => meal.foods)));
const timer = messageTimer(() => {
	news = null;
});
onDestroy(timer.stop);

function change(next: DietMeal[], text?: string): void {
	const before = meals;
	meals = next;
	timer.stop();
	news = null;
	if (!text) return;
	news = {
		text,
		undo: () => {
			meals = before;
			timer.stop();
			news = null;
		},
	};
	timer.start();
}

const edit = (id: string, foods: (before: Food[]) => Food[]) =>
	meals.map((meal) => (meal.id === id ? { ...meal, foods: foods(meal.foods) } : meal));

function saveFood(mealId: string, food: Food): void {
	change(
		edit(mealId, (foods) =>
			foods.some((other) => other.id === food.id)
				? foods.map((other) => (other.id === food.id ? food : other))
				: [...foods, food],
		),
	);
}

function saveMeal(id: string | null, newName: string): void {
	change(
		id
			? meals.map((meal) => (meal.id === id ? { ...meal, name: newName } : meal))
			: [...meals, { id: crypto.randomUUID(), name: newName, foods: [] }],
	);
}

function moveMeal(id: string, by: -1 | 1): void {
	const at = meals.findIndex((meal) => meal.id === id);
	const moved = meals[at];
	if (!moved) return;
	const next = meals.toSpliced(at, 1);
	next.splice(at + by, 0, moved);
	change(next);
}
</script>

{#snippet undoButton()}
	<Button variant="quiet" onclick={() => news?.undo()}>{t.undo}</Button>
{/snippet}

<Screen
	title={t.dietTitle}
	back={{ href: '/nutrition', label: i18n.messages.shell.tabs.nutrition }}
>
	<div class="flex flex-col gap-2">
		<label for={`${uid}-name`} class="text-sm font-semibold">{t.dietName}</label>
		<input
			id={`${uid}-name`}
			class="field"
			autocomplete="off"
			placeholder={t.dietNameHint}
			bind:value={name}
		>
	</div>

	<section aria-labelledby={`${uid}-day`} class="flex flex-col gap-2">
		<h2 id={`${uid}-day`} class="text-sm font-semibold text-ink-2">{t.eachDay}</h2>
		<div class="grid grid-cols-2 gap-6">
			<p class="flex flex-col">
				<span class="text-3xl leading-tight font-bold tracking-tight"
					>{format.whole(day.kcal)}</span
				>
				<span class="text-sm text-ink-2">{t.kcal}</span>
			</p>
			<p class="flex flex-col">
				<span class="text-3xl leading-tight font-bold tracking-tight">
					{format.whole(day.protein)}<span class="text-xl">{' '}g</span>
				</span>
				<span class="text-sm text-ink-2">{t.ofProtein}</span>
			</p>
		</div>
	</section>

	{#each meals as meal, i (meal.id)}
		<section
			aria-labelledby={`${uid}-${meal.id}`}
			class="flex flex-col overflow-hidden rounded-card bg-surface"
		>
			<div class="flex items-center gap-3 py-2 pr-2 pl-4">
				<div class="min-w-0 flex-1">
					<h2
						id={`${uid}-${meal.id}`}
						class="text-xl leading-snug font-bold tracking-tight wrap-anywhere"
					>
						{meal.name}
					</h2>
					{#if meal.foods.length}
						<p class="text-sm text-ink-2">{format.numbers(meal.foods)}</p>
					{/if}
				</div>
				<Button
					variant="quiet"
					icon
					aria-label={t.mealOptions(meal.name)}
					onclick={(event) =>
						mealSheet?.open(meal, event.currentTarget as HTMLElement, {
							first: i === 0,
							last: i === meals.length - 1,
						})}
				>
					<Icon name="more" />
				</Button>
			</div>
			{#if meal.foods.length}
				<ul class="divide-y divide-line border-t border-line">
					{#each meal.foods as food (food.id)}
						<li>
							<button
								type="button"
								class="row pressable flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left"
								onclick={(event) => foodSheet?.open(meal, food, event.currentTarget)}
							>
								<span class="flex min-w-0 flex-1 flex-col gap-0.5">
									<span class="text-base leading-snug wrap-anywhere">{food.name}</span>
									<span class="text-[13px] leading-4 text-ink-2">{format.numbers([food])}</span>
								</span>
								<span class="shrink-0 text-base font-[560]">{format.amount(food)}</span>
								<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			<div class={['p-2', meal.foods.length && 'border-t border-line']}>
				<Button
					variant="quiet"
					class="w-full"
					aria-label={t.addFoodTo(meal.name)}
					onclick={(event) => foodSheet?.open(meal, null, event.currentTarget as HTMLElement)}
				>
					<Icon name="plus" class="size-5" />
					{t.addFood}
				</Button>
			</div>
		</section>
	{/each}

	<Button
		variant="quiet"
		class="w-full"
		onclick={(event) => mealSheet?.open(null, event.currentTarget as HTMLElement)}
	>
		<Icon name="plus" class="size-5" />
		{t.addMeal}
	</Button>

	<div class="flex flex-col gap-2">
		<Button href="/nutrition" class="min-h-14 w-full text-lg">{t.done}</Button>
		{#if !fresh}
			<Button variant="danger" class="w-full">{t.removeDiet}</Button>
		{/if}
		<p class="pt-1 text-center text-sm text-ink-2">{t.savedAsYouGo}</p>
	</div>

	<FoodSheet
		bind:this={foodSheet}
		text={t}
		{format}
		onsave={saveFood}
		onremove={(mealId, food) =>
			change(
				edit(mealId, (foods) => foods.filter((other) => other.id !== food.id)),
				t.removedNews(food.name),
			)}
	/>
	<MealOptionsSheet
		bind:this={mealSheet}
		text={t}
		onsave={saveMeal}
		onmove={moveMeal}
		onremove={(meal) =>
			change(
				meals.filter((other) => other.id !== meal.id),
				t.removedNews(meal.name),
			)}
	/>
	<Toast open={!!news} text={news?.text ?? ''} kind="trash" of={news} action={undoButton} />
</Screen>

<style>
.row:active {
	background-color: var(--color-fill);
	transform: none;
}

@media (hover: hover) and (pointer: fine) {
	.row:hover {
		background-color: var(--color-fill);
	}
}
</style>
