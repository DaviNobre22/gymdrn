<script lang="ts">
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { readNumber } from './number.ts';

let { text, onsave }: { text: NutritionMessages; onsave: (kg: number) => void } = $props();

const uid = $props.id();
let sheet = $state<Sheet>();
let value = $state('');
let wrong = $state(false);

export function open(opener: HTMLElement): void {
	value = '';
	wrong = false;
	sheet?.open(opener);
}

function save(event: SubmitEvent): void {
	event.preventDefault();
	const kg = readNumber(value);
	if (kg === null || kg < 20 || kg > 400) {
		wrong = true;
		return;
	}
	onsave(kg);
	sheet?.dismiss();
}
</script>

<Sheet bind:this={sheet} title={text.weightTitle}>
	<form class="flex flex-col gap-4" onsubmit={save} novalidate>
		<div class="flex flex-col gap-2">
			<label for={uid} class="text-sm font-semibold">{text.weightLabel}</label>
			<input
				id={uid}
				class="field"
				inputmode="decimal"
				autocomplete="off"
				bind:value
				aria-invalid={wrong || undefined}
				aria-describedby={wrong ? `${uid}-error` : undefined}
				oninput={() => {
					wrong = false;
				}}
			>
		</div>
		{#if wrong}
			<p id={`${uid}-error`} role="alert" class="text-sm text-danger">{text.weightWrong}</p>
		{/if}
		<Button type="submit" class="w-full">{text.saveWeight}</Button>
	</form>
</Sheet>
