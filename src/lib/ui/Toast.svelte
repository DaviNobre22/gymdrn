<script lang="ts">
import type { Snippet } from 'svelte';

let { text, action }: { text: string; action?: Snippet } = $props();

// Nothing that gets the focus may hide behind it.
$effect(() => {
	const root = document.documentElement;
	root.style.setProperty('--toast-space', '4rem');
	return () => root.style.removeProperty('--toast-space');
});
</script>

<div class="toast pointer-events-none fixed inset-x-0 z-10 px-3">
	<div
		class="glass pointer-events-auto mx-auto flex min-h-14 max-w-md items-center justify-between gap-3 py-1 pr-1 pl-4"
	>
		<p role="status" class="min-w-0 truncate text-sm font-medium text-ink">{text}</p>
		{@render action?.()}
	</div>
</div>

<style>
.toast {
	bottom: calc(var(--tab-bar-space) + 0.5rem);
}
</style>
