<script module lang="ts">
export type IconName =
	| 'workout'
	| 'exercises'
	| 'history'
	| 'settings'
	| 'back'
	| 'plus'
	| 'edit'
	| 'chevron-down'
	| 'check'
	| 'more';
</script>

<script lang="ts">
let { name, class: className = 'size-6' }: { name: IconName; class?: string } = $props();
</script>

<svg
	class={className}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.75"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	{#if name === 'workout'}
		<path d="M2 12h20M6.5 3v18M17.5 3v18M3.5 7v10M20.5 7v10" />
	{:else if name === 'exercises'}
		<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
	{:else if name === 'history'}
		<circle cx="12" cy="12" r="9" />
		<path d="M12 7v5l3 2" />
	{:else if name === 'back'}
		<path d="M15 5l-7 7 7 7" />
	{:else if name === 'chevron-down'}
		<path d="M6 9l6 6 6-6" />
	{:else if name === 'plus'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'edit'}
		<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
	{:else if name === 'check'}
		<path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="2.5" />
	{:else if name === 'more'}
		<circle cx="12" cy="5.5" r="1.25" fill="currentColor" stroke="none" />
		<circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" />
		<circle cx="12" cy="18.5" r="1.25" fill="currentColor" stroke="none" />
	{:else}
		<path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h9M17 17h3" />
		<circle cx="16" cy="7" r="2" />
		<circle cx="8" cy="12" r="2" />
		<circle cx="15" cy="17" r="2" />
	{/if}
</svg>
