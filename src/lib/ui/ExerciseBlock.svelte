<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import SetRow from '#lib/ui/SetRow.svelte';
import { type SetField, type SetState, workoutStore } from '#lib/workout/store.svelte.ts';

let {
	exerciseId,
	name,
	sets,
	currentSetId = null,
	onOptions,
	onSetOptions,
}: {
	exerciseId: string;
	name: string;
	sets: SetState[];
	currentSetId?: string | null;
	onOptions: (opener: HTMLElement | undefined) => void;
	onSetOptions: (setId: string, opener: HTMLElement | undefined) => void;
} = $props();

const w = $derived(i18n.messages.workout);
const kind = $derived(sets[0]?.kind ?? workoutStore.exercisesById[exerciseId]?.kind ?? 'weight');
const uid = $props.id();
const headingId = `${uid}-heading`;

let sectionEl = $state<HTMLElement | undefined>(undefined);
let headingEl = $state<HTMLHeadingElement | undefined>(undefined);
let triggerEl = $state<HTMLElement | undefined>(undefined);
const setRefs: Record<string, ReturnType<typeof SetRow> | undefined> = {};

/** Scrolls as little as shows `element`, clear of the notch and of the message at the top. */
function bringIn(element: HTMLElement | undefined): void {
	if (!element) return;
	const covered = document.querySelector<HTMLElement>('[data-message]')?.offsetHeight;
	element.style.scrollMarginTop = `calc(env(safe-area-inset-top) + ${covered ? covered + 16 : 8}px)`;
	element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

/** Brings the exercise on screen, its top first. The heading takes the focus: no keyboard. */
export function reveal(): void {
	headingEl?.focus({ preventScroll: true });
	bringIn(sectionEl);
}

export function focusOptions(): void {
	triggerEl?.focus();
}

/** After a move, which takes the button and its focus elsewhere. */
export function followOptions(): void {
	triggerEl?.focus({ preventScroll: true });
	bringIn(triggerEl);
}

export function focusSetOptions(setId: string): void {
	setRefs[setId]?.focusOptions();
}

export function revealSet(setId: string): void {
	bringIn(setRefs[setId]?.element());
}

export function focusSetField(setId: string, field: SetField): void {
	setRefs[setId]?.focusField(field);
}
</script>

<section bind:this={sectionEl} aria-labelledby={headingId} class="flex flex-col gap-2">
	<div class="flex min-h-12 items-start justify-between gap-2">
		<h2
			bind:this={headingEl}
			id={headingId}
			tabindex="-1"
			class="min-w-0 flex-1 self-center text-xl leading-snug font-bold tracking-tight text-ink wrap-anywhere focus:outline-none"
		>
			{name}
		</h2>

		<Button
			variant="quiet"
			icon
			bind:element={triggerEl}
			aria-label={w.exerciseOptions(name)}
			aria-haspopup="dialog"
			onclick={() => onOptions(triggerEl)}
		>
			<Icon name="more" />
		</Button>
	</div>

	<div
		aria-hidden="true"
		class="grid items-center gap-1.5 text-xs font-medium text-ink-2 {kind === 'reps'
			? 'grid-cols-[3rem_1fr_3rem]'
			: kind === 'weight'
				? 'grid-cols-[3rem_1.6fr_1fr_3rem]'
				: 'grid-cols-[3rem_1fr_1fr_3rem]'}"
	>
		<span></span>
		{#if kind === 'weight'}
			<span class="text-center">{w.units.weight}</span>
			<span class="text-center">{w.units.reps}</span>
		{:else if kind === 'reps'}
			<span class="text-center">{w.units.reps}</span>
		{:else}
			<span class="text-center">{w.units.minutes}</span>
			<span class="text-center">{w.units.seconds}</span>
		{/if}
		<span></span>
	</div>

	<div class="flex flex-col gap-1">
		{#each sets as entry, index (entry.id)}
			<SetRow
				bind:this={setRefs[entry.id]}
				{entry}
				{index}
				current={currentSetId === entry.id}
				lastSet={workoutStore.lastSetFor(exerciseId, index)}
				fallback={workoutStore.fallbackRowFor(exerciseId, index)}
				onOptions={(opener) => onSetOptions(entry.id, opener)}
			/>
		{/each}
	</div>

	<Button variant="plain" onclick={() => workoutStore.addSet(exerciseId)} class="mt-1 w-full">
		<Icon name="plus" />
		{w.addSet}
	</Button>
</section>
