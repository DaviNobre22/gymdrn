<script lang="ts">
import type { Snippet } from 'svelte';

let { open, text, action }: { open: boolean; text: string; action?: Snippet } = $props();

let wrapEl: HTMLElement;
let lastText = '';
const shown = $derived.by(() => {
	if (open && text) lastText = text;
	return lastText;
});

// Nothing that gets focus may hide behind it; page room stays until the screen is left.
$effect(() => {
	if (!open) return;
	const root = document.documentElement;
	root.style.setProperty('--toast-space', '4rem');
	wrapEl.closest('main')?.style.setProperty('--toast-room', '4rem');
	return () => root.style.removeProperty('--toast-space');
});
</script>

<div bind:this={wrapEl} class={['message toast fixed', open && 'open']}>
	<div
		class={[
			'glass mx-auto flex min-h-14 max-w-md items-center justify-between gap-3 py-1 pr-1 pl-4',
			action && 'pointer-events-auto',
		]}
	>
		<p role="status" class="min-w-0 truncate text-sm font-medium text-ink">{shown}</p>
		{@render action?.()}
	</div>
</div>
