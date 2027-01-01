<script lang="ts">
import { onMount } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { type Meal, target } from '#lib/nutrition/day.ts';
import { type Food, total } from '#lib/nutrition/food.ts';
import { foodFormat } from '#lib/nutrition/format.ts';
import Gauges from '#lib/nutrition/Gauges.svelte';
import LoadFailed from '#lib/nutrition/LoadFailed.svelte';
import MealSheet from '#lib/nutrition/MealSheet.svelte';
import NutritionNews from '#lib/nutrition/NutritionNews.svelte';
import { nutrition } from '#lib/nutrition/nutrition.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const t = $derived(data.text);
const format = $derived(foodFormat(t, i18n.language));

let mealSheet = $state<MealSheet>();

onMount(nutrition.keepFresh);

const diet = $derived(nutrition.diet);
const goal = $derived(target(diet));
const hasDiet = $derived(!!diet?.meals.some((meal) => meal.foods.length));
/** Has its own card, which needs a diet. */
const next = $derived(
	hasDiet ? nutrition.meals.find((meal) => !meal.eaten && meal.foods.length) : undefined,
);
const others = $derived(nutrition.meals.filter((meal) => meal !== next));

const nameOf = (meal: Meal) => (meal.extra ? t.extraName : meal.name);
const foodNames = (foods: readonly Food[]) => foods.map((food) => food.name).join(', ');
</script>

<Screen title={i18n.messages.shell.tabs.nutrition}>
	{#if nutrition.status === 'loading'}
		<Skeleton>
			<div class="flex flex-col gap-6">
				<div class="grid grid-cols-2 gap-6">
					{#each [0, 1] as i (i)}
						<div class="flex flex-col gap-2">
							<div class="h-8 w-3/5 rounded-chip bg-fill"></div>
							<div class="h-5 w-4/5 rounded-chip bg-fill"></div>
							<div class="h-2 rounded-full bg-fill"></div>
						</div>
					{/each}
				</div>
				<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
					<div class="h-5 w-1/4 rounded-chip bg-fill"></div>
					<div class="h-6 w-2/5 rounded-chip bg-fill"></div>
					<div class="h-28 w-4/5 rounded-chip bg-fill"></div>
					<div class="h-14 rounded-control bg-fill"></div>
				</div>
				<div class="h-28 rounded-card bg-fill"></div>
			</div>
		</Skeleton>
	{:else if nutrition.status === 'failed'}
		<LoadFailed text={t} />
	{:else}
		{#if !hasDiet}
			<section class="flex flex-col gap-4 rounded-card bg-surface p-4">
				<Icon name="nutrition" class="size-8" />
				<div class="flex flex-col gap-1">
					<h2 class="text-xl font-bold tracking-tight">{t.emptyTitle}</h2>
					<p class="text-base text-ink-2">{t.emptyText}</p>
				</div>
				<Button href="/nutrition/diet" class="min-h-14 w-full text-lg">{t.make}</Button>
			</section>
		{:else}
			<Gauges text={t} />

			{#if next}
				<section
					aria-labelledby="next-meal"
					class="flex flex-col gap-3 rounded-card bg-surface p-4"
				>
					<div class="flex items-start justify-between gap-3">
						<div class="flex min-w-0 flex-col gap-1">
							<h2 id="next-meal" class="text-sm font-semibold text-ink-2">{t.next}</h2>
							<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">{next.name}</p>
							<p class="text-sm text-ink-2">{format.numbers(next.foods)}</p>
						</div>
						<Button
							variant="quiet"
							class="shrink-0"
							onclick={(event) => mealSheet?.open(next, event.currentTarget as HTMLElement)}
							>{t.change}</Button
						>
					</div>
					{#if next.changed}
						<p class="text-sm font-[560]">{t.changedToday}</p>
					{/if}
					<ul class="flex flex-col gap-1.5 py-1">
						{#each next.foods as food (food.id)}
							<li class="flex justify-between gap-4 text-base leading-snug">
								<span class="min-w-0 flex-1 wrap-anywhere">{food.name}</span>
								<span class="amount text-right text-ink-2 wrap-anywhere">
									{format.amount(food)}
								</span>
							</li>
						{/each}
					</ul>
					<Button onclick={() => nutrition.eat(next, t)} class="min-h-14 w-full text-lg">
						{t.ateIt}
					</Button>
				</section>
			{:else}
				<section class="flex items-center gap-3 done rounded-card p-4">
					<span class="big"><Icon name="check" class="size-6 shrink-0" /></span>
					<div>
						<h2 class="text-base font-bold">{t.allDone}</h2>
						<p class="text-sm">{t.allDoneText}</p>
					</div>
				</section>
			{/if}
		{/if}

		<!-- What was eaten stays in sight, also after the diet is removed. -->
		{#if hasDiet || others.length}
			<section aria-labelledby="today" class="flex flex-col gap-2">
				<h2 id="today" class="text-sm font-semibold text-ink-2">{t.today}</h2>
				{#if others.length}
					<ul class="divide-y divide-line overflow-hidden rounded-card bg-surface">
						{#each others as meal (meal.id)}
							<li>
								<button
									type="button"
									class="row pressable flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left"
									onclick={(event) => mealSheet?.open(meal, event.currentTarget)}
								>
									<span class="flex min-w-0 flex-1 flex-col gap-0.5">
										<span class="text-base leading-snug font-[560] wrap-anywhere">
											{nameOf(meal)}
										</span>
										<span class="truncate text-[13px] leading-4 text-ink-2">
											{foodNames(meal.foods) || t.noFoods}
										</span>
									</span>
									<span class="shrink-0 text-sm text-ink-2">
										{format.whole(total(meal.foods).kcal)}
										{t.kcal}
									</span>
									{#if meal.eaten}
										<span
											class="inline-flex size-6 shrink-0 items-center justify-center rounded-full tick"
										>
											<Icon name="check" class="size-4" />
											<span class="sr-only">{t.eaten}</span>
										</span>
									{:else}
										<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
									{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
				<Button
					variant="quiet"
					class="w-full"
					onclick={(event) => mealSheet?.open(null, event.currentTarget as HTMLElement)}
				>
					<Icon name="plus" class="size-5" />
					{t.extra}
				</Button>
			</section>
		{/if}

		{#if hasDiet}
			<section
				aria-labelledby="diet"
				class="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4"
			>
				<div class="flex min-w-0 flex-col gap-1">
					<h2 id="diet" class="text-sm font-semibold text-ink-2">{t.diet}</h2>
					<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">
						{diet?.name || t.dietNameHint}
					</p>
					<p class="text-sm text-ink-2">
						{t.aDay(
							`${format.whole(goal.kcal)} ${t.kcal} · ${format.whole(goal.protein)} ${t.protein}`,
						)}
					</p>
				</div>
				<Button variant="quiet" href="/nutrition/diet">{t.changeDiet}</Button>
				<p class="w-full text-sm text-ink-2">{t.onlyHere}</p>
			</section>
		{/if}
	{/if}

	<MealSheet
		bind:this={mealSheet}
		text={t}
		{format}
		onsave={(meal, foods, eaten, dayId) => nutrition.saveDay(dayId, meal, foods, eaten, t)}
	/>
	<NutritionNews text={t} />
</Screen>

<style>
/* Here and not as shared classes: those are all in the first load. */
.amount {
	max-width: 40%;
}

.done {
	background-color: var(--color-accent-soft);
}

.tick {
	background-color: var(--color-accent);
	color: var(--color-on-accent);
}

.big {
	color: var(--color-accent);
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
