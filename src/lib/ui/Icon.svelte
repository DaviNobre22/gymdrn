<script module lang="ts">
export type IconName = 'workout' | 'exercises' | 'history' | 'settings';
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
		<path d="M6.5 12h11M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5" />
	{:else if name === 'exercises'}
		<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
	{:else if name === 'history'}
		<circle cx="12" cy="12" r="9" />
		<path d="M12 7v5l3 2" />
	{:else}
		<path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h9M17 17h3" />
		<circle cx="16" cy="7" r="2" />
		<circle cx="8" cy="12" r="2" />
		<circle cx="15" cy="17" r="2" />
	{/if}
</svg>
