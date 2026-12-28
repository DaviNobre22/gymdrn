<script module lang="ts">
export interface ChoiceOption<T extends string> {
	value: T;
	label: string;
	lang?: string;
}
</script>

<script lang="ts" generics="T extends string">
let {
	label,
	options,
	value = $bindable(),
	onchange,
}: {
	label: string;
	options: readonly ChoiceOption<T>[];
	value: T;
	onchange?: (value: T) => void;
} = $props();

const name = $props.id();
</script>

<fieldset class="flex flex-col gap-2">
	<legend class="mb-2 text-sm font-semibold text-ink">{label}</legend>
	<div class="flex gap-1 rounded-card border border-line bg-fill p-1">
		{#each options as option (option.value)}
			<label
				class="option pressable flex min-h-12 flex-auto cursor-pointer items-center justify-center rounded-control px-1.5 text-center text-base leading-none font-medium whitespace-nowrap text-ink select-none"
			>
				<input
					class="sr-only"
					type="radio"
					{name}
					value={option.value}
					checked={value === option.value}
					onchange={() => {
						value = option.value;
						onchange?.(option.value);
					}}
				>
				<span lang={option.lang}>{option.label}</span>
			</label>
		{/each}
	</div>
</fieldset>

<style>
.option:has(input:checked) {
	background-color: var(--color-primary);
	color: var(--color-on-primary);
	font-weight: 600;
}

.option:has(input:focus-visible) {
	outline: 2px solid var(--color-ink);
	outline-offset: 2px;
}

@media (hover: hover) and (pointer: fine) {
	.option:not(:has(input:checked)):hover {
		background-color: color-mix(in srgb, var(--color-ink) 6%, transparent);
	}
}
</style>
