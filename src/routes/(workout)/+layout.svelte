<script lang="ts">
import WorkoutScreen from '#lib/workout/WorkoutScreen.svelte';
import { page } from '$app/state';
import type { LayoutProps } from './$types';

let { children }: LayoutProps = $props();

const isHere = $derived(page.url.pathname === '/workout');
// Opened at the list of exercises, there is no workout screen to come back to yet.
let wasHere = $state(false);
$effect.pre(() => {
	if (isHere) wasHere = true;
});
</script>

<!-- Hidden, not gone: building every set again made each added exercise slower than the last. -->
{#if isHere || wasHere}
	<WorkoutScreen hidden={!isHere} />
{/if}
{@render children()}
