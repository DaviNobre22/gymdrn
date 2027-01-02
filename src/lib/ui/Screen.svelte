<script lang="ts">
import { type Snippet, untrack } from 'svelte';
import { enter } from './enter.ts';
import Icon from './Icon.svelte';

let {
	title,
	back,
	action,
	hidden = false,
	children,
}: {
	title: string;
	back?: { href: string; label: string };
	action?: Snippet;
	/** Kept while another screen is in its place. It arrives again when it comes back. */
	hidden?: boolean;
	children?: Snippet;
} = $props();

let mainEl: HTMLElement;

$effect(() => {
	if (hidden) {
		// The room kept for a message lasts until the screen is left.
		mainEl.removeAttribute('style');
		return;
	}
	return untrack(() => enter(mainEl, () => back?.href));
});
</script>

<svelte:head>
	{#if !hidden}
		<title>{title} · gymdrn</title>
	{/if}
</svelte:head>

<main
	bind:this={mainEl}
	{hidden}
	class={['screen mx-auto flex w-full max-w-2xl flex-col gap-6', back && 'has-back']}
>
	<header class="flex flex-col gap-3">
		{#if back}
			<a
				href={back.href}
				class="flat pressable inline-flex h-12 w-fit max-w-full items-center gap-1 rounded-control pr-4 pl-2 text-base font-[560] text-ink select-none"
			>
				<Icon name="back" class="size-5 shrink-0" />
				<span class="truncate">{back.label}</span>
			</a>
		{/if}
		<div class="flex min-h-12 flex-wrap items-start justify-between gap-x-3 gap-y-2">
			<h1
				tabindex="-1"
				class="title max-w-full min-w-0 self-center text-3xl leading-tight font-bold tracking-tight text-ink focus:outline-none"
			>
				{title}
			</h1>
			{#if action}
				<div class="ml-auto max-w-full shrink-0">{@render action()}</div>
			{/if}
		</div>
	</header>
	{@render children?.()}
</main>

<style>
.screen {
	padding-top: calc(var(--top-strip) + 1rem);
	padding-right: calc(env(safe-area-inset-right) + 1rem);
	padding-bottom: calc(
		var(--tab-bar-space) +
		var(--toast-room, 0rem) +
		var(--problem-room, 0rem) +
		var(--rest-room, 0rem) +
		1.5rem
	);
	padding-left: calc(env(safe-area-inset-left) + 1rem);
}

.screen[hidden] {
	display: none;
}

.screen.has-back {
	padding-top: calc(var(--top-strip) + 0.5rem);
}

.title {
	overflow-wrap: anywhere;
	hyphens: auto;
}
</style>
