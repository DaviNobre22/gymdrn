<script module lang="ts">
export interface SelectOption {
	value: string;
	label: string;
}
</script>

<script lang="ts">
import Icon from './Icon.svelte';

let {
	label,
	value = $bindable(),
	options,
	emptyLabel,
	labelInside = false,
	onchange,
}: {
	label: string;
	value: string;
	options: readonly SelectOption[];
	emptyLabel: string;
	labelInside?: boolean;
	onchange?: () => void;
} = $props();

const id = $props.id();
</script>

{#if labelInside}
	<div class="relative min-w-0">
		<label
			for={id}
			class="pointer-events-none absolute top-1.5 left-3 text-xs leading-tight font-medium text-ink-2"
		>
			{label}
		</label>
		<select
			{id}
			bind:value
			{onchange}
			class="h-[52px] w-full min-w-0 appearance-none truncate rounded-control border border-line bg-fill pt-5 pr-10 pb-1 pl-3 text-base leading-tight text-ink"
		>
			<option value="">{emptyLabel}</option>
			{#each options as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
		<Icon
			name="chevron-down"
			class="pointer-events-none absolute top-1/2 right-[14px] size-5 -translate-y-1/2 text-ink-2"
		/>
	</div>
{:else}
	<div class="flex flex-col gap-2">
		<label for={id} class="text-sm font-semibold text-ink">{label}</label>
		<div class="relative">
			<select
				{id}
				bind:value
				{onchange}
				class="min-h-12 w-full appearance-none truncate rounded-control border border-line bg-fill pr-10 pl-3 text-base text-ink"
			>
				<option value="">{emptyLabel}</option>
				{#each options as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
			<Icon
				name="chevron-down"
				class="pointer-events-none absolute top-1/2 right-[14px] size-5 -translate-y-1/2 text-ink-2"
			/>
		</div>
	</div>
{/if}
