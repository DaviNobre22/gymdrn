<script lang="ts">
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import type { Food, Meal } from './day.ts';
import { readNumber } from './number.ts';

let {
	text,
	numbers,
	onsave,
	onundo,
}: {
	text: NutritionMessages;
	numbers: (foods: readonly Food[]) => string;
	/** No `id` is food outside the diet. */
	onsave: (id: string | null, foods: Food[], eaten: boolean) => void;
	onundo: (id: string) => void;
} = $props();

const uid = $props.id();
let sheet = $state<Sheet>();
let nameEl = $state<HTMLInputElement>();
let meal = $state.raw<Meal | null>(null);
let foods = $state.raw<Food[]>([]);
let adding = $state(false);
let name = $state('');
let kcal = $state('');
let protein = $state('');
let wrong = $state(false);

const changed = $derived(adding || foods !== meal?.foods);

export function open(next: Meal | null, opener: HTMLElement): void {
	meal = next;
	foods = next?.foods ?? [];
	clearForm();
	adding = !next;
	sheet?.open(opener);
}

function clearForm(): void {
	adding = false;
	name = '';
	kcal = '';
	protein = '';
	wrong = false;
}

/** Puts what is typed in the list. False when it is half filled in. */
function take(): boolean {
	if (!adding || (meal && !name.trim() && !kcal.trim() && !protein.trim())) return true;
	const energy = readNumber(kcal);
	const grams = protein.trim() ? readNumber(protein) : 0;
	if (!name.trim() || energy === null || grams === null) {
		wrong = true;
		return false;
	}
	foods = [...foods, { id: crypto.randomUUID(), name: name.trim(), kcal: energy, protein: grams }];
	clearForm();
	return true;
}

function save(eaten: boolean): void {
	if (!take()) return;
	onsave(meal?.id ?? null, foods, eaten);
	sheet?.dismiss();
}

function startAdding(): void {
	if (!take()) return;
	adding = true;
	requestAnimationFrame(() => nameEl?.focus());
}
</script>

<Sheet bind:this={sheet} title={meal?.name ?? text.extra}>
	<form
		class="flex flex-col gap-4"
		novalidate
		onsubmit={(event) => {
			event.preventDefault();
			save(meal ? meal.eaten : true);
		}}
	>
		{#if meal}
			<p class="-mt-2 text-sm text-ink-2">{numbers(foods)}</p>
			{#if meal.agent}
				<div class="flex items-center gap-3 rounded-control bg-fill py-1 pr-1 pl-3">
					<p class="min-w-0 flex-1 py-2 text-sm">{text.byAgentText(meal.agent.name)}</p>
					<Button
						variant="quiet"
						class="shrink-0"
						onclick={() => {
							if (meal) onundo(meal.id);
							sheet?.dismiss();
						}}
						>{text.undo}</Button
					>
				</div>
			{/if}
			{#if foods.length}
				<ul class="divide-y divide-line">
					{#each foods as food (food.id)}
						<li class="flex min-h-14 items-center gap-3">
							<span class="flex min-w-0 flex-1 flex-col py-2">
								<span class="text-base leading-snug wrap-anywhere">{food.name}</span>
								<span class="text-[13px] leading-4 text-ink-2">{numbers([food])}</span>
							</span>
							<Button
								variant="quiet"
								icon
								aria-label={text.remove(food.name)}
								onclick={() => {
									foods = foods.filter((other) => other.id !== food.id);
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

		{#if adding}
			<div class="flex flex-col gap-3">
				<div class="flex flex-col gap-2">
					<label for={`${uid}-name`} class="text-sm font-semibold">{text.foodName}</label>
					<input
						bind:this={nameEl}
						id={`${uid}-name`}
						class="field"
						autocomplete="off"
						placeholder={text.foodNameHint}
						bind:value={name}
						aria-invalid={(wrong && !name.trim()) || undefined}
					>
				</div>
				<div class="grid grid-cols-2 gap-3">
					<div class="flex flex-col gap-2">
						<label for={`${uid}-kcal`} class="text-sm font-semibold">{text.foodKcal}</label>
						<input
							id={`${uid}-kcal`}
							class="field"
							inputmode="decimal"
							autocomplete="off"
							bind:value={kcal}
							aria-invalid={(wrong && readNumber(kcal) === null) || undefined}
						>
					</div>
					<div class="flex flex-col gap-2">
						<label for={`${uid}-protein`} class="text-sm font-semibold">{text.foodProtein}</label>
						<input
							id={`${uid}-protein`}
							class="field"
							inputmode="decimal"
							autocomplete="off"
							bind:value={protein}
						>
					</div>
				</div>
				{#if wrong}
					<p role="alert" class="text-sm text-danger">{text.foodMissing}</p>
				{/if}
			</div>
		{/if}

		{#if meal}
			<Button variant="quiet" onclick={startAdding} class="w-full">
				<Icon name="plus" class="size-5" />
				{text.addFood}
			</Button>
			{#if changed}
				<p class="text-sm text-ink-2">{text.onlyToday}</p>
			{/if}
			<div class="flex flex-col gap-2">
				{#if !meal.eaten}
					<Button onclick={() => save(true)} disabled={!foods.length && !adding} class="w-full">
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
		{:else}
			<Button type="submit" class="w-full">{text.add}</Button>
		{/if}
	</form>
</Sheet>
