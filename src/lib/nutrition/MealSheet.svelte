<script lang="ts">
import { tick } from 'svelte';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import type { Meal } from './day.ts';
import FoodFields from './FoodFields.svelte';
import type { Food } from './food.ts';
import type { foodFormat } from './format.ts';
import { nutrition } from './nutrition.svelte.ts';

let {
	text,
	format,
	onsave,
}: {
	text: NutritionMessages;
	format: ReturnType<typeof foodFormat>;
	/** No `meal` is food outside the diet. False when it couldn't be saved: the sheet stays. */
	onsave: (meal: Meal | null, foods: Food[], eaten: boolean, dayId: string) => Promise<boolean>;
} = $props();

let sheet = $state<Sheet>();
let fields = $state<FoodFields>();
let meal = $state.raw<Meal | null>(null);
let foods = $state.raw<Food[]>([]);
let dayId = '';
/** The food being written, in the place of the list. Null is a new one. */
let writing = $state.raw<{ food: Food | null } | null>(null);
let busy = $state(false);
let failed = $state(false);

const changed = $derived(foods !== meal?.foods);
const name = $derived(meal && (meal.extra ? text.extraName : meal.name));
const title = $derived(writing && meal ? (writing.food?.name ?? text.addFood) : name);

export async function open(next: Meal | null, opener: HTMLElement): Promise<void> {
	meal = next;
	foods = next?.foods ?? [];
	dayId = nutrition.dayId;
	writing = next ? null : { food: null };
	failed = false;
	sheet?.open(opener);
	if (next) return;
	await tick();
	fields?.fill(null);
	fields?.focus();
}

async function write(food: Food | null): Promise<void> {
	await sheet?.change(() => {
		writing = { food };
	});
	fields?.fill(food);
	if (!food) fields?.focus();
}

/** Puts what is written in the list, and goes back to it. */
function keep(): void {
	const next = fields?.read();
	if (!next) return;
	const known = foods.some((other) => other.id === next.id);
	void sheet?.change(() => {
		foods = known ? foods.map((other) => (other.id === next.id ? next : other)) : [...foods, next];
		writing = null;
	});
}

async function save(eaten: boolean, saved = foods): Promise<void> {
	if (busy) return;
	busy = true;
	failed = !(await onsave(meal, saved, eaten, dayId));
	busy = false;
	if (!failed) sheet?.dismiss();
}

function submit(event: SubmitEvent): void {
	event.preventDefault();
	if (meal && writing) {
		keep();
		return;
	}
	if (meal) {
		void save(meal.eaten);
		return;
	}
	const food = fields?.read();
	if (food) void save(true, [food]);
}
</script>

<Sheet bind:this={sheet} title={title ?? text.extra}>
	<form class="flex flex-col gap-4" novalidate onsubmit={submit}>
		{#if writing}
			<FoodFields bind:this={fields} {text} {format} />
		{:else}
			<p class="-mt-2 text-sm text-ink-2">{format.numbers(foods)}</p>
			{#if foods.length}
				<ul class="foods divide-y divide-line">
					{#each foods as food (food.id)}
						<li class="flex items-center gap-1">
							<button
								type="button"
								class="row pressable flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-control py-2 text-left"
								onclick={() => write(food)}
							>
								<span class="flex min-w-0 flex-1 flex-col">
									<span class="text-base leading-snug wrap-anywhere">{food.name}</span>
									<span class="text-[13px] leading-4 text-ink-2">{format.numbers([food])}</span>
								</span>
								<span class="amount text-right text-base font-[560] wrap-anywhere">
									{format.amount(food)}
								</span>
								<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
							</button>
							<Button
								variant="quiet"
								icon
								aria-label={text.remove(food.name)}
								onclick={() => {
									foods = foods.filter((other) => other.id !== food.id);
									sheet?.focusTitle();
								}}
							>
								<Icon name="trash" class="size-5" />
							</Button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-base text-ink-2">{text.noFoods}</p>
			{/if}
		{/if}

		{#if failed}
			<p role="alert" class="text-sm text-danger">{text.saveFailed}</p>
		{/if}

		{#if !meal}
			<Button type="submit" class="w-full">{text.add}</Button>
		{:else if writing}
			<Button type="submit" class="w-full">{writing.food ? text.keepFood : text.addFood}</Button>
		{:else}
			<Button variant="quiet" onclick={() => write(null)} class="w-full">
				<Icon name="plus" class="size-5" />
				{text.addFood}
			</Button>
			{#if changed && !meal.extra}
				<p class="text-sm text-ink-2">{text.onlyToday}</p>
			{/if}
			<div class="flex flex-col gap-2">
				{#if !meal.eaten}
					<Button onclick={() => save(true)} disabled={!foods.length} class="w-full">
						{text.ateIt}
					</Button>
				{/if}
				{#if changed}
					<Button variant={meal.eaten ? 'primary' : 'quiet'} type="submit" class="w-full">
						{text.save}
					</Button>
				{/if}
				{#if meal.eaten}
					<Button variant="quiet" onclick={() => save(false)} class="w-full">
						{text.notEaten}
					</Button>
				{/if}
			</div>
		{/if}
	</form>
</Sheet>

<style>
/* Here and not as shared classes: those are all in the first load. */
.amount {
	max-width: 40%;
}

.foods {
	margin-left: -0.5rem;
}

.row {
	padding-inline: 0.5rem;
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
