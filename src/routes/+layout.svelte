<script lang="ts">
import './layout.css';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { startSync } from '#lib/sync/start.ts';
import { theme } from '#lib/theme.svelte.ts';
import { enterKind } from '#lib/ui/enter.ts';
import RestAlert from '#lib/ui/RestAlert.svelte';
import TabBar from '#lib/ui/TabBar.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { onNavigate } from '$app/navigation';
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
	!onWorkoutScreen || (workoutStore.status !== 'open' && (workoutStore.loaded || waitDone)),
);

let enterTimer: ReturnType<typeof setTimeout> | undefined;

onNavigate((navigation) => {
	clearTimeout(enterTimer);
	const root = document.documentElement;
	delete root.dataset.enter;

	if (!navigation.from || !navigation.to) return;
	// A swipe back on an iPhone already moves the screen, and older browsers don't say if they did.
	if (navigation.type === 'popstate' && navigation.event.hasUAVisualTransition !== false) return;

	const kind = enterKind(navigation.from.url.pathname, navigation.to.url.pathname);
	if (!kind) return;

	root.dataset.enter = kind;
	enterTimer = setTimeout(() => {
		delete root.dataset.enter;
	}, 500);
});

$effect(() => {
	const scheme = matchMedia('(prefers-color-scheme: dark)');
	const onSchemeChange = () => theme.sync();
	const onLanguageChange = () => {
		void i18n.sync();
	};

	theme.sync();
	scheme.addEventListener('change', onSchemeChange);
	window.addEventListener('languagechange', onLanguageChange);
	startSync();

	return () => {
		scheme.removeEventListener('change', onSchemeChange);
		window.removeEventListener('languagechange', onLanguageChange);
		clearTimeout(enterTimer);
	};
});
</script>

{#if showTabBar}
	<TabBar />
{/if}
<RestAlert {showDock} />
{@render children()}
