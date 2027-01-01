<script lang="ts">
import './layout.css';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { startSync } from '#lib/sync/start.ts';
import { theme } from '#lib/theme.svelte.ts';
import { leave } from '#lib/ui/enter.ts';
import { leaveBehind } from '#lib/ui/message.ts';
import RestAlert from '#lib/ui/RestAlert.svelte';
import TabBar from '#lib/ui/TabBar.svelte';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { onNavigate } from '$app/navigation';
import { page } from '$app/state';
import type { LayoutProps } from './$types';

let { children }: LayoutProps = $props();

const path = $derived(page.url.pathname);
const onWorkoutScreen = $derived(path === '/workout');
const inNewRoutine = $derived(
	path === '/routines/draft' ||
		path === '/routines/draft/add' ||
		(path === '/routines/new' && !page.url.searchParams.get('from')) ||
		(path === '/exercises/new' && page.url.searchParams.get('routine') === 'draft'),
);
const showDock = $derived(onWorkoutScreen && workoutStore.status === 'open');
let waitDone = $state(false);

// Wait briefly only on opening at the workout, so the tab bar doesn't flash before the Dock replaces it.
$effect(() => {
	if (!onWorkoutScreen) {
		waitDone = true;
		return;
	}
	if (workoutStore.loaded || waitDone) return;
	const timer = setTimeout(() => {
		waitDone = true;
	}, 150);
	return () => clearTimeout(timer);
});

const showTabBar = $derived(
	!inNewRoutine &&
		(!onWorkoutScreen || (workoutStore.status !== 'open' && (workoutStore.loaded || waitDone))),
);

onNavigate((navigation) => {
	if (
		navigation.from &&
		navigation.to &&
		navigation.from.url.pathname === navigation.to.url.pathname
	) {
		return;
	}
	if (
		!navigation.from ||
		!navigation.to ||
		// A swipe back on an iPhone already moves the screen, and older browsers don't say if they did.
		(navigation.type === 'popstate' && navigation.event.hasUAVisualTransition !== false)
	) {
		leave(null);
		return;
	}
	leaveBehind();
	leave({
		from: navigation.from.url.pathname,
		to: navigation.to.url.pathname,
		type: navigation.type,
		delta: navigation.type === 'popstate' ? navigation.delta : undefined,
	});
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
	};
});
</script>

<div class="top-strip"></div>
{#if showTabBar}
	<TabBar />
{/if}
<RestAlert {showDock} />
{@render children()}
