<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { eatenTotal, target } from './day.ts';
import { nutrition } from './nutrition.svelte.ts';

let { text }: { text: NutritionMessages } = $props();

const whole = $derived(new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 }));
const goal = $derived(target(nutrition.diet));
const eaten = $derived(eatenTotal(nutrition.meals));
const kcalLeft = $derived(Math.round(goal.kcal) - Math.round(eaten.kcal));

const shift = (part: number, whole: number) =>
	`translateX(${Math.min(0, (whole ? part / whole : 0) * 100 - 100)}%)`;
</script>

<!-- kcal is a limit, so it counts down in ink. Protein is something to reach, so it fills in green. -->
<div class="grid grid-cols-2 gap-6">
	<div class="flex flex-col gap-2">
		<p class="flex flex-col">
			<span class="text-3xl leading-tight font-bold tracking-tight">
				{whole.format(Math.abs(kcalLeft))}
			</span>
			<span class="text-sm text-ink-2">
				{kcalLeft < 0 ? text.over(text.kcal) : text.left(text.kcal)}
			</span>
		</p>
		<div aria-hidden="true" class="track overflow-hidden rounded-full">
			<div class="bar rounded-full bg-ink" style:transform={shift(eaten.kcal, goal.kcal)}></div>
		</div>
	</div>
	<div class="flex flex-col gap-2">
		<p class="flex flex-col">
			<span class="text-3xl leading-tight font-bold tracking-tight">
				{whole.format(eaten.protein)}<span class="text-xl">{' '}g</span>
			</span>
			<span class="text-sm text-ink-2">
				{text.gramsOf(whole.format(goal.protein), text.proteinName)}
			</span>
		</p>
		<div aria-hidden="true" class="track overflow-hidden rounded-full">
			<div
				class="bar protein rounded-full"
				style:transform={shift(eaten.protein, goal.protein)}
			></div>
		</div>
	</div>
</div>

<style>
/* Here and not as shared classes: those are all in the first load. */
.track {
	height: 6px;
	background-color: var(--color-line);
}

.bar {
	height: 100%;
}

.protein {
	background-color: var(--color-accent);
}

.bar {
	transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (prefers-reduced-motion: reduce) {
	.bar {
		transition: none;
	}
}
</style>
