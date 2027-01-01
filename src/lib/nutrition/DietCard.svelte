<script lang="ts">
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import { averages, weeksLeft } from './day.ts';

const HEIGHT = 96;
const PAD = 8;

let {
	name,
	goal,
	weights,
	text,
	kg,
	onadd,
}: {
	name: string;
	goal: number;
	/** One a day, oldest first. */
	weights: readonly number[];
	text: NutritionMessages;
	kg: (value: number) => string;
	onadd: (opener: HTMLElement) => void;
} = $props();

const headingId = $props.id();
let width = $state(0);

const trend = $derived(averages(weights));
const now = $derived(trend.at(-1) ?? 0);
const togo = $derived(Math.round((now - goal) * 10) / 10);
const weeks = $derived(weeksLeft(weights, goal));
const low = $derived(Math.min(goal, ...weights));
const high = $derived(Math.max(goal, ...weights));
const x = (i: number) => PAD + (i / Math.max(1, weights.length - 1)) * (width - PAD * 2);
const y = (value: number) => PAD + ((high - value) / (high - low || 1)) * (HEIGHT - PAD * 2);
const line = $derived(
	trend.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(''),
);
</script>

<section aria-labelledby={headingId} class="flex flex-col gap-4 rounded-card bg-surface p-4">
	<div class="flex flex-col gap-1">
		<h2 id={headingId} class="text-sm font-semibold text-ink-2">{text.diet}</h2>
		<p class="text-xl leading-snug font-bold tracking-tight wrap-anywhere">{name}</p>
		<p class="text-sm text-ink-2">{text.untilWeight(kg(goal))}</p>
	</div>

	<div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
		<p class="flex flex-col">
			<span class="text-[13px] leading-4 text-ink-2">{text.average}</span>
			<span class="text-2xl leading-tight font-bold tracking-tight">
				{kg(now)} <span class="text-base font-medium text-ink-2">kg</span>
			</span>
		</p>
		<p class="text-sm">
			<span class="block font-[560]">{togo > 0 ? text.toGo(kg(togo)) : text.reached}</span>
			{#if togo > 0 && weeks}
				<span class="block text-[13px] leading-4 text-ink-2">{text.pace(weeks)}</span>
			{/if}
		</p>
	</div>

	<div bind:clientWidth={width} class="relative h-24">
		{#if width > 0}
			<svg
				role="img"
				aria-label={text.chart(kg(trend[0] ?? 0), kg(now))}
				{width}
				height={HEIGHT}
				class="block"
			>
				<line
					x1={PAD}
					x2={width - PAD}
					y1={y(goal)}
					y2={y(goal)}
					stroke="var(--color-accent)"
					stroke-width="1.5"
					stroke-dasharray="4 4"
				/>
				{#each weights as weight, i (i)}
					<circle cx={x(i)} cy={y(weight)} r="2" fill="var(--color-line-control)" opacity="0.6" />
				{/each}
				<path
					d={line}
					fill="none"
					stroke="var(--color-ink)"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
				<circle
					cx={x(weights.length - 1)}
					cy={y(now)}
					r="5"
					fill="var(--color-ink)"
					stroke="var(--color-surface)"
					stroke-width="2"
				/>
				<text x={PAD} y={y(goal) - 6} fill="var(--color-accent)" font-size="12" font-weight="560">
					{text.goal(kg(goal))}
				</text>
			</svg>
		{/if}
	</div>

	<Button
		variant="quiet"
		onclick={(event) => onadd(event.currentTarget as HTMLElement)}
		class="w-full"
		>{text.addWeight}</Button
	>
</section>
