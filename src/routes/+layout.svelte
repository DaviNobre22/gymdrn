<script lang="ts">
import './layout.css';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { theme } from '#lib/theme.svelte.ts';
import RestAlert from '#lib/ui/RestAlert.svelte';
import TabBar from '#lib/ui/TabBar.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { page } from '$app/state';
import type { LayoutProps } from './$types';

let { children }: LayoutProps = $props();

const onWorkoutScreen = $derived(page.url.pathname === '/');
const showDock = $derived(onWorkoutScreen && workoutStore.status === 'open');
let waitDone = $state(false);

// Wait briefly on the first read so the tab bar doesn't flash before the Dock replaces it.
$effect(() => {
	if (!onWorkoutScreen || workoutStore.loaded || waitDone) return;
	const timer = setTimeout(() => {
		waitDone = true;
	}, 150);
	return () => clearTimeout(timer);
});

const showTabBar = $derived(
	!onWorkoutScreen ||
		workoutStore.status === 'none' ||
		workoutStore.status === 'failed' ||
		(workoutStore.loaded && workoutStore.status !== 'open') ||
		(!workoutStore.loaded && waitDone),
);

$effect(() => {
	const scheme = matchMedia('(prefers-color-scheme: dark)');
	const onSchemeChange = () => theme.sync();
	const onLanguageChange = () => {
		void i18n.sync();
	};

	theme.sync();
	scheme.addEventListener('change', onSchemeChange);
	window.addEventListener('languagechange', onLanguageChange);

	return () => {
		scheme.removeEventListener('change', onSchemeChange);
		window.removeEventListener('languagechange', onLanguageChange);
	};
});
</script>

{#if showTabBar}
	<TabBar />
{/if}
<RestAlert {showDock} />
{@render children()}
