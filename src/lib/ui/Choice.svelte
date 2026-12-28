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
	<legend class="mb-2 text-sm font-semibold text-text">{label}</legend>
	<div class="grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-line bg-surface p-1">
		{#each options as option (option.value)}
			<label
				class="option pressable flex min-h-12 cursor-pointer items-center justify-center rounded-lg px-2 py-2 text-center text-sm leading-tight font-medium text-text select-none"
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
	background-color: var(--color-action);
	color: var(--color-on-action);
	font-weight: 600;
}

.option:has(input:focus-visible) {
	outline: 2px solid var(--color-action);
	outline-offset: 2px;
}

@media (hover: hover) and (pointer: fine) {
	.option:not(:has(input:checked)):hover {
		background-color: color-mix(in srgb, var(--color-text) 6%, transparent);
	}
}
</style>
