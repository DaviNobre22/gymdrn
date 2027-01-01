<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { day } from './day.svelte.ts';
import { eatenTotal } from './day.ts';
import { sampleTarget } from './sample.ts';

let { text }: { text: NutritionMessages } = $props();

const whole = $derived(new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 }));
const eaten = $derived(eatenTotal(day.meals));
const kcalLeft = $derived(sampleTarget.kcal - eaten.kcal);

const shift = (share: number) => `translateX(${Math.min(0, (share - 1) * 100)}%)`;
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
		<div aria-hidden="true" class="h-1.5 overflow-hidden rounded-full bg-line">
			<div
				class="bar h-full rounded-full bg-ink"
				style:transform={shift(eaten.kcal / sampleTarget.kcal)}
			></div>
		</div>
	</div>
	<div class="flex flex-col gap-2">
		<p class="flex flex-col">
			<span class="text-3xl leading-tight font-bold tracking-tight">
				{whole.format(eaten.protein)}<span class="text-xl">{' '}g</span>
			</span>
			<span class="text-sm text-ink-2">
				{text.gramsOf(whole.format(sampleTarget.protein), text.proteinName)}
			</span>
		</p>
		<div aria-hidden="true" class="h-1.5 overflow-hidden rounded-full bg-line">
			<div
				class="bar h-full rounded-full bg-accent"
				style:transform={shift(eaten.protein / sampleTarget.protein)}
			></div>
		</div>
	</div>
</div>

<style>
.bar {
	transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (prefers-reduced-motion: reduce) {
	.bar {
		transition: none;
	}
}
</style>
