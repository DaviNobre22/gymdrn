<script lang="ts">
import { onMount } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import { rest } from '#lib/workout/rest.svelte.ts';
import { workoutStore } from '#lib/workout/store.svelte.ts';
import { beforeNavigate } from '$app/navigation';

let { showDock }: { showDock: boolean } = $props();

const w = $derived(i18n.messages.workout);
const showToast = $derived(rest.over && !showDock);

let audioCtx: AudioContext | null = null;
let needsPrepare = true;

function prepareAudio(): void {
	if (!needsPrepare || workoutStore.status !== 'open') return;
	needsPrepare = false;
	try {
		const session = (navigator as { audioSession?: { type: string } }).audioSession;
		if (session) session.type = 'ambient';
		if (typeof AudioContext === 'undefined') return;
		audioCtx ??= new AudioContext();
		if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
	} catch {
		// No sound must never break the timer.
	}
}

function alertEnd(): void {
	try {
		if (!audioCtx && typeof AudioContext !== 'undefined') audioCtx = new AudioContext();
		if (audioCtx) {
			if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
			const now = audioCtx.currentTime;
			for (const offset of [0, 0.22]) {
				const osc = audioCtx.createOscillator();
				const gain = audioCtx.createGain();
				osc.frequency.value = 880;
				gain.gain.setValueAtTime(0.15, now + offset);
				gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
				osc.connect(gain);
				gain.connect(audioCtx.destination);
				osc.start(now + offset);
				osc.stop(now + offset + 0.15);
			}
		}
	} catch {
		// No sound must never break the timer.
	}
	try {
		navigator.vibrate?.([150, 80, 150]);
	} catch {
		// Ignore when vibration is not available or blocked.
	}
}

onMount(() => {
	const stop = rest.watch(alertEnd);
	// Run audio setup after the tap's frame so creating AudioContext never delays the tap.
	const onTap = () => {
		if (!needsPrepare || workoutStore.status !== 'open') return;
		requestAnimationFrame(() => {
			if (document.visibilityState === 'visible') setTimeout(prepareAudio, 0);
		});
	};
	const onVisibility = () => {
		if (document.visibilityState === 'visible') needsPrepare = true;
	};
	document.addEventListener('pointerdown', onTap, { capture: true, passive: true });
	document.addEventListener('visibilitychange', onVisibility);
	return () => {
		stop();
		document.removeEventListener('pointerdown', onTap, { capture: true });
		document.removeEventListener('visibilitychange', onVisibility);
	};
});

beforeNavigate(() => {
	if (rest.over) rest.dismiss();
});

// Keep focused elements clear of the toast message.
$effect(() => {
	if (!showToast) return;
	const root = document.documentElement;
	root.style.setProperty('--toast-space', '4rem');
	return () => root.style.removeProperty('--toast-space');
});
</script>

<div aria-live="polite" class="sr-only">{rest.over ? w.dock.over : ''}</div>

{#if showToast}
	<aside aria-label={w.dock.over} class="alert-wrap pointer-events-none fixed inset-x-0 z-10 px-3">
		<div
			class="glass pointer-events-auto mx-auto flex max-w-md items-center justify-between gap-3 py-1 pr-1 pl-4"
		>
			<p class="min-w-0 truncate text-sm font-medium text-ink">{w.dock.over}</p>
			<Button variant="plain" href="/" class="shrink-0 rounded-[20px]!">
				{i18n.messages.shell.notFound.home}
			</Button>
		</div>
	</aside>
{/if}

<style>
.alert-wrap {
	--color-fill: var(--color-glass-fill);
	bottom: calc(var(--tab-bar-space) + 0.5rem);
}
</style>
