<script lang="ts">
import { onDestroy } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { day, kcalText } from '#lib/nutrition/day.svelte.ts';
import Gauges from '#lib/nutrition/Gauges.svelte';
import WorkoutCard from '#lib/today/WorkoutCard.svelte';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { page } from '$app/state';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const t = $derived(data.text);

// The design preview shows somebody without a diet with ?state=empty.
const hasDiet = $derived(page.url.searchParams.get('state') !== 'empty');
let workoutDone = $state(false);

day.use(i18n.language);
onDestroy(day.dismiss);

const next = $derived(day.next);
const numbers = $derived(kcalText(t, i18n.language));
</script>

{#snippet undoButton()}
	<Button variant="quiet" onclick={() => day.news?.undo()}>{t.undo}</Button>
{/snippet}

<Screen title={i18n.messages.shell.tabs.today}>
	{#snippet action()}
		<Button variant="quiet" icon href="/settings" aria-label={i18n.messages.shell.tabs.settings}>
			<Icon name="settings" />
		</Button>
	{/snippet}

	<WorkoutCard text={t} bind:done={workoutDone} />

	{#if hasDiet}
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
						<span class="text-sm text-ink-2">
							{next.foods.map((food) => food.name).join(', ')}
						</span>
						<span class="text-sm text-ink-2">{numbers(next.foods)}</span>
					</a>
					<!-- One main action at a time: the workout first, then the meal. -->
					<Button
						variant={workoutDone ? 'primary' : 'quiet'}
						onclick={() => day.eat(next, t)}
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
		<Button variant="quiet" href="/nutrition?state=empty" class="w-full">
			<Icon name="nutrition" class="size-5" />
			{t.followDiet}
		</Button>
	{/if}

	<Toast
		open={!!day.news}
		text={day.news?.text ?? ''}
		kind="check"
		of={day.news}
		action={undoButton}
	/>
</Screen>
