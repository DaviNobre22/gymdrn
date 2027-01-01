<script lang="ts">
import { onMount } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { foodFormat } from '#lib/nutrition/format.ts';
import Gauges from '#lib/nutrition/Gauges.svelte';
import LoadFailed from '#lib/nutrition/LoadFailed.svelte';
import NutritionNews from '#lib/nutrition/NutritionNews.svelte';
import { nutrition } from '#lib/nutrition/nutrition.svelte.ts';
import WorkoutCard from '#lib/today/WorkoutCard.svelte';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const t = $derived(data.text);
const format = $derived(foodFormat(t, i18n.language));
const next = $derived(nutrition.next);
let workoutIsMain = $state(true);

onMount(nutrition.keepFresh);
</script>

<Screen title={i18n.messages.shell.tabs.today}>
	{#snippet action()}
		<Button variant="quiet" icon href="/settings" aria-label={i18n.messages.shell.tabs.settings}>
			<Icon name="settings" />
		</Button>
	{/snippet}

	<WorkoutCard text={t} bind:isMain={workoutIsMain} />

	{#if nutrition.status === 'loading'}
		<Skeleton><div class="h-72 rounded-card bg-surface"></div></Skeleton>
	{:else if nutrition.status === 'failed'}
		<LoadFailed text={t} />
	{:else if nutrition.hasDiet}
		<section aria-labelledby="food" class="flex flex-col gap-4 rounded-card bg-surface p-4">
			<h2 id="food" class="sr-only">{t.food}</h2>
			<Gauges text={t} />
			{#if next}
				<div class="flex flex-col gap-3 border-t border-line pt-4">
					<a
						href="/nutrition"
						class="pressable flex flex-col gap-1 rounded-control underline-offset-4 hover:underline"
					>
						<span class="text-sm font-semibold text-ink-2">{t.next}</span>
						<span
							class="inline-flex items-center gap-1 text-xl leading-snug font-bold tracking-tight"
						>
							<span class="min-w-0 wrap-anywhere">{next.name}</span>
							<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
						</span>
						<span class="text-sm text-ink-2 wrap-anywhere">
							{next.foods.map((food) => food.name).join(', ')}
						</span>
						<span class="text-sm text-ink-2">{format.numbers(next.foods)}</span>
					</a>
					<!-- One main button at a time: the workout first, then the meal. -->
					<Button
						variant={workoutIsMain ? 'quiet' : 'primary'}
						onclick={() => nutrition.eat(next, t)}
						class="min-h-14 w-full text-lg"
						>{t.ateIt}</Button
					>
				</div>
			{:else}
				<a
					href="/nutrition"
					class="pressable flex min-h-12 items-center gap-3 border-t border-line pt-4"
				>
					<Icon name="check" class="size-6 shrink-0 text-accent" />
					<span class="min-w-0 flex-1 text-base font-[560]">{t.allDoneText}</span>
					<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
				</a>
			{/if}
		</section>
	{:else}
		<Button variant="quiet" href="/nutrition" class="w-full">
			<Icon name="nutrition" class="size-5" />
			{t.followDiet}
		</Button>
	{/if}

	<NutritionNews text={t} />
</Screen>
