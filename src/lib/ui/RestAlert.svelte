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

/** After the tap has been answered, and soon enough for the phone to still count it as a tap. */
const PREPARE_MS = 100;
/** A sound the phone held back for longer than this would come at the wrong time. */
const LATE_MS = 1000;

let audio: AudioContext | null = null;
let isReady = false;
let isBeeping = false;

/** Phones only play sound once a tap has allowed it. Then it sleeps until the rest ends. */
async function prepare(): Promise<void> {
	try {
		// Plays over the person's music instead of stopping it.
		const { audioSession } = navigator as { audioSession?: { type: string } };
		if (audioSession) audioSession.type = 'ambient';
		audio ??= new AudioContext();
		await audio.resume();
		isReady = true;
		if (!isBeeping) await audio.suspend();
	} catch {
		// The next tap tries again. The rest ends the same without sound.
	}
}

function sleep(): void {
	isBeeping = false;
	void audio?.suspend().catch(() => {});
}

async function beep(): Promise<void> {
	if (!audio) return;
	const asked = Date.now();
	isBeeping = true;
	try {
		await audio.resume();
		if (Date.now() - asked > LATE_MS) {
			sleep();
			return;
		}
		for (const delay of [0, 0.22]) {
			const at = audio.currentTime + delay;
			const tone = audio.createOscillator();
			const volume = audio.createGain();
			tone.frequency.value = 880;
			volume.gain.setValueAtTime(0.15, at);
			volume.gain.exponentialRampToValueAtTime(0.001, at + 0.14);
			tone.connect(volume).connect(audio.destination);
			tone.start(at);
			tone.stop(at + 0.15);
			if (delay) tone.onended = sleep;
		}
	} catch {
		// The Dock and the message still say it.
		isBeeping = false;
	}
}

function alertEnd(): void {
	void beep();
	navigator.vibrate?.([150, 80, 150]);
}

onMount(() => {
	const stop = rest.watch(alertEnd);
	// A click, not a pointerdown: a finger going down is not a tap yet, and allows no sound.
	const onClick = () => {
		if (isReady || (workoutStore.status !== 'open' && !rest.active)) return;
		setTimeout(prepare, PREPARE_MS);
	};
	// A locked phone may have taken the sound away.
	const onVisibility = () => {
		isReady = false;
	};
	document.addEventListener('click', onClick, { capture: true });
	document.addEventListener('visibilitychange', onVisibility);
	return () => {
		stop();
		document.removeEventListener('click', onClick, { capture: true });
		document.removeEventListener('visibilitychange', onVisibility);
	};
});

beforeNavigate(() => {
	rest.dismiss();
});

// Keep focused elements clear of the toast message; page room stays until the screen is left.
$effect(() => {
	if (!showToast) return;
	const root = document.documentElement;
	root.style.setProperty('--rest-space', '4rem');
	document.querySelector('main')?.style.setProperty('--rest-room', '4rem');
	return () => root.style.removeProperty('--rest-space');
});
</script>

<div aria-live="polite" class="sr-only">{rest.over ? w.dock.over : ''}</div>

<aside aria-label={w.dock.over} class={['message alert-wrap fixed', showToast && 'open']}>
	<div class="glass mx-auto flex max-w-md items-center justify-between gap-3 py-1 pr-1 pl-4">
		<p class="min-w-0 truncate text-sm font-medium text-ink">{w.dock.over}</p>
		<Button variant="plain" href="/" class="shrink-0 rounded-[20px]!">
			{i18n.messages.shell.notFound.home}
		</Button>
	</div>
</aside>

<style>
.alert-wrap {
	--color-fill: var(--color-glass-fill);
	/* Above another message, if there is one. */
	--under: var(--toast-space, 0rem);
}
</style>
