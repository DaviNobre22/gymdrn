<script lang="ts">
import { onMount } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { page } from '$app/state';
import { takePlace } from './bar.ts';
import Icon, { type IconName } from './Icon.svelte';

let navEl: HTMLElement;
onMount(() => takePlace(navEl));

const baseTabs: { href: string; icon: IconName; label: () => string }[] = [
	{ href: '/', icon: 'workout', label: () => i18n.messages.shell.tabs.workout },
	{ href: '/nutrition', icon: 'nutrition', label: () => i18n.messages.shell.tabs.nutrition },
	{ href: '/exercises', icon: 'exercises', label: () => i18n.messages.shell.tabs.exercises },
	{ href: '/settings', icon: 'settings', label: () => i18n.messages.shell.tabs.settings },
];

function isCurrent(href: string): boolean {
	const path = page.url.pathname;
	const within = (screen: string) => path === screen || path.startsWith(`${screen}/`);
	if (href === '/') return path === '/' || within('/routines') || within('/history');
	return within(href);
}

const tabs = $derived(
	baseTabs.map((tab) => ({ ...tab, label: tab.label(), active: isCurrent(tab.href) })),
);
</script>

<nav
	bind:this={navEl}
	aria-label={i18n.messages.shell.navigation}
	class="tab-bar glass fixed z-10 mx-auto max-w-md p-1"
>
	<ul class="flex">
		{#each tabs as tab (tab.href)}
			<li class="flex-1">
				<a
					href={tab.href}
					aria-current={tab.active ? 'page' : undefined}
					class="tab-link pressable relative flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[20px] text-xs font-[560] select-none {tab.active
						? 'bg-glass-fill'
						: ''}"
				>
					<Icon name={tab.icon} filled={tab.active} />
					<span class="whitespace-nowrap">{tab.label}</span>
				</a>
			</li>
		{/each}
	</ul>
</nav>

<style>
.tab-bar {
	right: max(0.75rem, env(safe-area-inset-right));
	bottom: var(--tab-bar-gap);
	left: max(0.75rem, env(safe-area-inset-left));
}

.tab-link:focus-visible {
	outline-offset: -2px;
}

@media (hover: hover) and (pointer: fine) {
	.tab-link:not([aria-current="page"]):hover {
		background-color: var(--color-glass-fill);
	}
}
</style>
