<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';

let {
	title,
	back,
	action,
	children,
}: {
	title: string;
	back?: { href: string; label: string };
	action?: Snippet;
	children?: Snippet;
} = $props();
</script>

<svelte:head>
	<title>{title} · gymdrn</title>
</svelte:head>

<main class={['screen mx-auto flex w-full max-w-2xl flex-col gap-6', back && 'has-back']}>
	<header class="flex flex-col gap-1">
		{#if back}
			<a
				href={back.href}
				class="pressable inline-flex h-12 w-fit items-center gap-1 rounded-lg pr-3 text-base font-medium text-action select-none"
			>
				<Icon name="back" class="size-5" />
				<span>{back.label}</span>
			</a>
		{/if}
		<div class="flex min-h-12 items-center justify-between gap-3">
			<h1 class="min-w-0 text-3xl leading-tight font-bold tracking-tight text-text">{title}</h1>
			{#if action}
				<div class="shrink-0">{@render action()}</div>
			{/if}
		</div>
	</header>
	{@render children?.()}
</main>

<style>
.screen {
	padding-top: calc(env(safe-area-inset-top) + 1rem);
	padding-right: calc(env(safe-area-inset-right) + 1.25rem);
	padding-bottom: calc(var(--tab-bar-height) + env(safe-area-inset-bottom) + 1.5rem);
	padding-left: calc(env(safe-area-inset-left) + 1.25rem);
}

.screen.has-back {
	padding-top: calc(env(safe-area-inset-top) + 0.5rem);
}
</style>
