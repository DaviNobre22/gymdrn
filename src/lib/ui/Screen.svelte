<script lang="ts">
import type { Snippet } from 'svelte';

let { title, children }: { title: string; children?: Snippet } = $props();
</script>

<svelte:head>
	<title>{title} · gymdrn</title>
</svelte:head>

<main class="screen mx-auto flex w-full max-w-2xl flex-col gap-6">
	<h1 class="text-3xl font-bold tracking-tight text-text">{title}</h1>
	{@render children?.()}
</main>

<style>
.screen {
	padding-top: calc(env(safe-area-inset-top) + 1.5rem);
	padding-right: calc(env(safe-area-inset-right) + 1.25rem);
	padding-bottom: calc(var(--tab-bar-height) + env(safe-area-inset-bottom) + 1.5rem);
	padding-left: calc(env(safe-area-inset-left) + 1.25rem);
}
</style>
