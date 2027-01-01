<script lang="ts">
import { onDestroy } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import DietCard from '#lib/nutrition/DietCard.svelte';
import { day, kcalText } from '#lib/nutrition/day.svelte.ts';
import { total } from '#lib/nutrition/day.ts';
import Gauges from '#lib/nutrition/Gauges.svelte';
import MealSheet from '#lib/nutrition/MealSheet.svelte';
import { sampleGoal, sampleName } from '#lib/nutrition/sample.ts';
import WeightSheet from '#lib/nutrition/WeightSheet.svelte';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { page } from '$app/state';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const t = $derived(data.text);

// The design preview shows its other states with ?state=loading, empty or failed.
let view = $state(page.url.searchParams.get('state') ?? 'ready');
let mealSheet = $state<MealSheet>();
let weightSheet = $state<WeightSheet>();

day.use(i18n.language);
onDestroy(day.dismiss);

const oneDecimal = $derived(new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }));
const next = $derived(day.next);
const others = $derived(day.meals.filter((meal) => meal !== next));
const numbers = $derived(kcalText(t, i18n.language));
</script>

{#snippet undoButton()}
	<Button variant="quiet" onclick={() => day.news?.undo()}>{t.undo}</Button>
{/snippet}

<Screen title={i18n.messages.shell.tabs.nutrition}>
	{#if view === 'loading'}
		<Skeleton>
			<div class="flex flex-col gap-6">
				<div class="grid grid-cols-2 gap-6">
					{#each [0, 1] as i (i)}
						<div class="flex flex-col gap-2">
							<div class="h-9 w-3/5 rounded-chip bg-fill"></div>
							<div class="h-5 w-4/5 rounded-chip bg-fill"></div>
							<div class="h-1.5 rounded-full bg-fill"></div>
						</div>
					{/each}
				</div>
				<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
					<div class="h-5 w-1/4 rounded-chip bg-fill"></div>
					<div class="h-7 w-2/5 rounded-chip bg-fill"></div>
					<div class="h-28 w-3/4 rounded-chip bg-fill"></div>
					<div class="h-14 rounded-control bg-fill"></div>
				</div>
				<div class="h-52 rounded-card bg-fill"></div>
			</div>
		</Skeleton>
	{:else if view === 'failed'}
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{t.failed}</p>
			<Button variant="quiet" onclick={() => (view = 'ready')}>
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
	{:else if view === 'empty'}
		<section class="flex flex-col gap-4 rounded-card bg-surface p-4">
			<Icon name="nutrition" class="size-8" />
			<div class="flex flex-col gap-1">
				<h2 class="text-xl font-bold tracking-tight">{t.emptyTitle}</h2>
				<p class="text-base text-ink-2">{t.emptyText}</p>
			</div>
			<div class="flex flex-col gap-2">
				<Button onclick={() => (view = 'ready')} class="min-h-14 w-full text-lg">{t.make}</Button>
				<Button variant="quiet" href="/settings/agents" class="w-full">{t.ask}</Button>
			</div>
		</section>
	{:else}
		<Gauges text={t} />

		{#if next}
			<section aria-labelledby="next-meal" class="flex flex-col gap-3 rounded-card bg-surface p-4">
				<div class="flex items-start justify-between gap-3">
					<div class="flex min-w-0 flex-col gap-1">
						<h2 id="next-meal" class="text-sm font-semibold text-ink-2">{t.next}</h2>
						<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">{next.name}</p>
						<p class="text-sm text-ink-2">{numbers(next.foods)}</p>
					</div>
					<Button
						variant="quiet"
						class="shrink-0"
						onclick={(event) => mealSheet?.open(next, event.currentTarget as HTMLElement)}
						>{t.change}</Button
					>
				</div>
				{#if next.agent}
					<p class="text-sm font-[560]">{t.byAgent(next.agent.name)}</p>
				{/if}
				<ul class="flex flex-col gap-1.5 py-1">
					{#each next.foods as food (food.id)}
						<li class="text-base leading-snug wrap-anywhere">{food.name}</li>
					{/each}
				</ul>
				<Button onclick={() => day.eat(next, t)} class="min-h-14 w-full text-lg">{t.ateIt}</Button>
			</section>
		{:else}
			<section class="flex items-center gap-3 rounded-card bg-accent-soft p-4">
				<Icon name="check" class="size-6 shrink-0 text-accent" />
				<div>
					<h2 class="text-base font-bold">{t.allDone}</h2>
					<p class="text-sm">{t.allDoneText}</p>
				</div>
			</section>
		{/if}

		<section aria-labelledby="today" class="flex flex-col gap-2">
			<h2 id="today" class="text-sm font-semibold text-ink-2">{t.today}</h2>
			<ul class="divide-y divide-line overflow-hidden rounded-card bg-surface">
				{#each others as meal (meal.id)}
					<li>
						<button
							type="button"
							class="row pressable flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left"
							aria-label={`${t.openMeal(meal.name)}${meal.eaten ? `, ${t.eaten}` : ''}`}
							onclick={(event) => mealSheet?.open(meal, event.currentTarget)}
						>
							<span class="flex min-w-0 flex-1 flex-col gap-0.5">
								<span class="text-base leading-snug font-[560] wrap-anywhere">{meal.name}</span>
								<span class="truncate text-[13px] leading-4 text-ink-2">
									{meal.agent
										? t.byAgent(meal.agent.name)
										: meal.foods.map((food) => food.name).join(', ')}
								</span>
							</span>
							<span class="shrink-0 text-sm text-ink-2">
								{new Intl.NumberFormat(i18n.language).format(total(meal.foods).kcal)}
								{t.kcal}
							</span>
							{#if meal.eaten}
								<span
									class="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent"
								>
									<Icon name="check" class="size-4" />
								</span>
							{:else}
								<Icon name="back" class="mx-1 size-4 shrink-0 rotate-180 text-ink-2" />
							{/if}
						</button>
					</li>
				{/each}
			</ul>
			<Button
				variant="quiet"
				class="mt-1 w-full"
				onclick={(event) => mealSheet?.open(null, event.currentTarget as HTMLElement)}
			>
				<Icon name="plus" class="size-5" />
				{t.extra}
			</Button>
		</section>

		<DietCard
			name={sampleName(i18n.language)}
			goal={sampleGoal}
			weights={day.weights}
			text={t}
			kg={(value) => oneDecimal.format(value)}
			onadd={(opener) => weightSheet?.open(opener)}
		/>
	{/if}

	<MealSheet
		bind:this={mealSheet}
		text={t}
		{numbers}
		onsave={(id, foods, eaten) => day.saveMeal(id, foods, eaten, t)}
		onundo={(id) => day.undoAgent(id, t)}
	/>
	<WeightSheet bind:this={weightSheet} text={t} onsave={(kg) => day.saveWeight(kg, t)} />
	<Toast
		open={!!day.news}
		text={day.news?.text ?? ''}
		kind="check"
		of={day.news}
		action={undoButton}
	/>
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
