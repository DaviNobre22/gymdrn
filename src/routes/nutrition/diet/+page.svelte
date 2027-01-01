<script lang="ts">
import { onMount, untrack } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import FoodSheet from '#lib/nutrition/FoodSheet.svelte';
import { type DietMeal, type Food, total } from '#lib/nutrition/food.ts';
import { foodFormat } from '#lib/nutrition/format.ts';
import LoadFailed from '#lib/nutrition/LoadFailed.svelte';
import MealOptionsSheet from '#lib/nutrition/MealOptionsSheet.svelte';
import NutritionNews from '#lib/nutrition/NutritionNews.svelte';
import { nutrition } from '#lib/nutrition/nutrition.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { goto } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const t = $derived(data.text);
const format = $derived(foodFormat(t, i18n.language));
const uid = $props.id();

// Nothing is saved until something is written, so looking around doesn't make a diet.
const start = untrack(() => ({
	id: crypto.randomUUID(),
	meals: data.text.starters.map((name): DietMeal => ({ id: crypto.randomUUID(), name, foods: [] })),
}));

let foodSheet = $state<FoodSheet>();
let mealSheet = $state<MealOptionsSheet>();
/** What was typed, which a slower save must not put back. */
let typedName = $state<string | null>(null);
let nameFailed = $state(false);
let removeFailed = $state(false);

onMount(nutrition.keepFresh);

const diet = $derived(nutrition.diet);
const meals = $derived(diet?.meals ?? start.meals);
const day = $derived(total(meals.flatMap((meal) => meal.foods)));

/** What the diet is changed from: the saved one, or the starting meals. */
const base = () => (diet ? { id: diet.id, meals: diet.meals } : start);

const changeMeals = (
	change: (meals: DietMeal[]) => DietMeal[],
	removed?: { text: string; undo: (meals: DietMeal[]) => DietMeal[] },
) => nutrition.changeDiet(base(), (now) => ({ meals: change(now.meals) }), removed);

const inMeal = (id: string, change: (foods: Food[]) => Food[]) => (all: DietMeal[]) => {
	// Removed in another tab: nothing may look saved.
	if (!all.some((meal) => meal.id === id)) throw new Error(`No meal ${id}`);
	return all.map((meal) => (meal.id === id ? { ...meal, foods: change(meal.foods) } : meal));
};

const without = <T extends { id: string }>(list: T[], id: string) =>
	list.filter((item) => item.id !== id);

const saveFood = (mealId: string, food: Food) =>
	changeMeals(
		inMeal(mealId, (foods) =>
			foods.some((other) => other.id === food.id)
				? foods.map((other) => (other.id === food.id ? food : other))
				: [...foods, food],
		),
	);

function removeFood(mealId: string, food: Food): Promise<boolean> {
	const foods = meals.find((meal) => meal.id === mealId)?.foods ?? [];
	const at = foods.findIndex((other) => other.id === food.id);
	return changeMeals(
		inMeal(mealId, (now) => without(now, food.id)),
		{
			text: t.removedNews(food.name),
			undo: inMeal(mealId, (now) => now.toSpliced(at, 0, food)),
		},
	);
}

function removeMeal(meal: DietMeal): Promise<boolean> {
	const at = meals.findIndex((other) => other.id === meal.id);
	return changeMeals((now) => without(now, meal.id), {
		text: t.removedNews(meal.name),
		undo: (now) => now.toSpliced(at, 0, meal),
	});
}

const saveMeal = (id: string | null, name: string) =>
	changeMeals((now) =>
		id
			? now.map((meal) => (meal.id === id ? { ...meal, name } : meal))
			: [...now, { id: crypto.randomUUID(), name, foods: [] }],
	);

const moveMeal = (id: string, by: -1 | 1) =>
	changeMeals((now) => {
		const at = now.findIndex((meal) => meal.id === id);
		const moved = now[at];
		return moved ? now.toSpliced(at, 1).toSpliced(at + by, 0, moved) : now;
	});

async function rename(name: string): Promise<void> {
	typedName = name;
	nameFailed = !(await nutrition.changeDiet(base(), () => ({ name })));
}

async function removeDiet(): Promise<void> {
	removeFailed = !(await nutrition.removeDiet(t));
	if (!removeFailed) await goto('/nutrition');
}
</script>

<Screen
	title={t.dietTitle}
	back={{ href: '/nutrition', label: i18n.messages.shell.tabs.nutrition }}
>
	{#if nutrition.status === 'loading'}
		<Skeleton>
			<div class="flex flex-col gap-6">
				<div class="h-14 rounded-control bg-fill"></div>
				<div class="h-14 rounded-chip bg-fill"></div>
				<div class="h-28 rounded-card bg-fill"></div>
				<div class="h-28 rounded-card bg-fill"></div>
			</div>
		</Skeleton>
	{:else if nutrition.status === 'failed'}
		<LoadFailed text={t} />
	{:else}
		<div class="flex flex-col gap-2">
			<label for={`${uid}-name`} class="text-sm font-semibold">{t.dietName}</label>
			<input
				id={`${uid}-name`}
				class="field"
				autocomplete="off"
				placeholder={t.dietNameHint}
				value={typedName ?? diet?.name ?? ''}
				oninput={(event) => rename(event.currentTarget.value)}
			>
			{#if nameFailed}
				<p role="alert" class="text-sm text-danger">{t.saveFailed}</p>
			{/if}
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
					<ul class="foods divide-y divide-line">
						{#each meal.foods as food (food.id)}
							<li>
								<button
									type="button"
									class="row pressable flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left"
									onclick={(event) => foodSheet?.open(meal, food, event.currentTarget)}
								>
									<span class="flex min-w-0 flex-1 flex-col gap-0.5">
										<span class="text-base leading-snug wrap-anywhere">{food.name}</span>
										<span class="text-[13px] leading-4 text-ink-2">{format.numbers([food])}</span>
									</span>
									<span class="amount text-right text-base font-[560] wrap-anywhere"
										>{format.amount(food)}</span
									>
									<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
								</button>
							</li>
						{/each}
					</ul>
				{/if}
				<div class="add">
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
			<p class="text-center text-sm text-ink-2">{t.savedAsYouGo}</p>
			<Button href="/nutrition" class="min-h-14 w-full text-lg">{t.done}</Button>
			{#if diet}
				<div class="remove">
					<Button variant="danger" class="w-full" onclick={removeDiet}>{t.removeDiet}</Button>
				</div>
				{#if removeFailed}
					<p role="alert" class="text-sm text-danger">{t.saveFailed}</p>
				{/if}
			{/if}
		</div>
	{/if}

	<FoodSheet bind:this={foodSheet} text={t} {format} onsave={saveFood} onremove={removeFood} />
	<MealOptionsSheet
		bind:this={mealSheet}
		text={t}
		onsave={saveMeal}
		onmove={moveMeal}
		onremove={removeMeal}
	/>
	<NutritionNews text={t} />
</Screen>

<style>
/* Here and not as shared classes: those are all in the first load. */
.amount {
	max-width: 40%;
}

.add {
	padding: 0.5rem;
}

.foods,
.foods + .add {
	border-top: 1px solid var(--color-line);
}

.remove {
	margin-top: 1rem;
}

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
