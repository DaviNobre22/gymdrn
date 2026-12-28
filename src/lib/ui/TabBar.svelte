<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import { page } from '$app/state';
import Icon, { type IconName } from './Icon.svelte';

const baseTabs: { href: string; icon: IconName; label: () => string }[] = [
	{ href: '/', icon: 'workout', label: () => i18n.messages.shell.tabs.workout },
	{ href: '/exercises', icon: 'exercises', label: () => i18n.messages.shell.tabs.exercises },
	{ href: '/history', icon: 'history', label: () => i18n.messages.shell.tabs.history },
	{ href: '/settings', icon: 'settings', label: () => i18n.messages.shell.tabs.settings },
];

function isCurrent(href: string): boolean {
	const path = page.url.pathname;
	return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}

const tabs = $derived(
	baseTabs.map((tab) => ({ ...tab, label: tab.label(), active: isCurrent(tab.href) })),
);
</script>

<nav
	aria-label={i18n.messages.shell.navigation}
	class="tab-bar fixed inset-x-0 bottom-0 z-10 border-t border-line bg-ground"
>
	<ul class="mx-auto flex max-w-2xl">
		{#each tabs as tab (tab.href)}
			<li class="flex-1">
				<a
					href={tab.href}
					aria-current={tab.active ? 'page' : undefined}
					class="tab-link pressable relative flex min-h-16 flex-col items-center justify-center gap-1 px-0.5 text-[13px] font-semibold select-none {tab.active
						? 'text-primary'
						: 'text-ink-2'}"
				>
					{#if tab.active}
						<span aria-hidden="true" class="absolute inset-x-4 top-0 h-0.5 bg-primary"></span>
					{/if}
					<Icon name={tab.icon} filled={tab.active} class="size-[26px]" />
					<span class="whitespace-nowrap">{tab.label}</span>
				</a>
			</li>
		{/each}
	</ul>
</nav>

<style>
.tab-bar {
	padding-right: env(safe-area-inset-right);
	padding-bottom: env(safe-area-inset-bottom);
	padding-left: env(safe-area-inset-left);
}

.tab-link:focus-visible {
	outline-offset: -2px;
}

@media (hover: hover) and (pointer: fine) {
	.tab-link:not([aria-current="page"]):hover {
		color: var(--color-ink);
	}
}
</style>
