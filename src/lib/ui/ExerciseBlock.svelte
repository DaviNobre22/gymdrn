<script lang="ts">
import { tick } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import SetRow from '#lib/ui/SetRow.svelte';
import { type SetState, workoutStore } from '#lib/workout/store.svelte.ts';

let {
	exerciseId,
	name,
	sets,
	canMoveUp,
	canMoveDown,
	onMoveUp,
	onMoveDown,
	onRemoveExercise,
	onRemoveSet,
}: {
	exerciseId: string;
	name: string;
	sets: SetState[];
	canMoveUp: boolean;
	canMoveDown: boolean;
	onMoveUp: () => void;
	onMoveDown: () => void;
	onRemoveExercise: () => void;
	onRemoveSet: (setId: string) => void;
} = $props();

const w = $derived(i18n.messages.workout);
const kind = $derived(sets[0]?.kind ?? workoutStore.exercisesById[exerciseId]?.kind ?? 'weight');
const uid = $props.id();
const headingId = `${uid}-heading`;
const menuId = `${uid}-menu`;

let sectionEl = $state<HTMLElement | undefined>(undefined);
let headingEl = $state<HTMLHeadingElement | undefined>(undefined);
let triggerEl = $state<HTMLButtonElement | undefined>(undefined);
let menuEl = $state<HTMLDivElement | undefined>(undefined);
const setRefs: Record<string, ReturnType<typeof SetRow> | undefined> = {};

function positionMenu(): void {
	if (!triggerEl || !menuEl) return;
	const rect = triggerEl.getBoundingClientRect();
	const nav = document.querySelector('nav');
	const bottomLimit = window.innerHeight - (nav?.offsetHeight ?? 64) - 8;
	const menuRect = menuEl.getBoundingClientRect();
	const width = menuRect.width || 200;
	const height = menuRect.height || 152;

	const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
	const belowTop = rect.bottom + 4;
	const top = belowTop + height <= bottomLimit ? belowTop : Math.max(8, rect.top - height - 4);

	menuEl.style.left = `${left}px`;
	menuEl.style.top = `${top}px`;
}

function openMenu(): void {
	if (!menuEl) return;
	menuEl.showPopover();
	positionMenu();
	const firstEnabled = menuEl.querySelector<HTMLButtonElement>('button:not(:disabled)');
	firstEnabled?.focus();
}

async function runAndClose(action: () => void, refocusTrigger: boolean): Promise<void> {
	menuEl?.hidePopover();
	action();
	if (!refocusTrigger) return;
	// Moving the exercise moves the button, which drops the focus.
	await tick();
	if (!triggerEl) return;
	triggerEl.focus({ preventScroll: true });
	bringIn(triggerEl);
}

/** Scrolls as little as shows `element`, clear of the message that stays at the top. */
function bringIn(element: HTMLElement | undefined): void {
	if (!element) return;
	const covered = document.querySelector<HTMLElement>('[data-message]')?.offsetHeight;
	element.style.scrollMarginTop = covered
		? `calc(env(safe-area-inset-top) + ${covered}px + 1rem)`
		: '';
	element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

/** Brings the exercise on screen, its top first. The heading takes the focus: no keyboard. */
export function reveal(): void {
	headingEl?.focus({ preventScroll: true });
	bringIn(sectionEl);
}

export function focusHeading(): void {
	triggerEl?.focus();
}

export function focusSetOptions(setId: string): void {
	setRefs[setId]?.focusOptions();
}
</script>

<section
	bind:this={sectionEl}
	aria-labelledby={headingId}
	class="flex scroll-mt-[calc(env(safe-area-inset-top)+0.5rem)] flex-col gap-2"
>
	<div class="flex min-h-12 items-start justify-between gap-2">
		<h2
			bind:this={headingEl}
			id={headingId}
			tabindex="-1"
			class="min-w-0 flex-1 self-center text-xl leading-snug font-bold tracking-tight text-text wrap-anywhere focus:outline-none"
		>
			{name}
		</h2>

		<button
			bind:this={triggerEl}
			type="button"
			aria-label={w.exerciseOptions(name)}
			aria-haspopup="menu"
			popovertarget={menuId}
			onclick={(event) => {
				event.preventDefault();
				if (menuEl?.matches(':popover-open')) menuEl.hidePopover();
				else openMenu();
			}}
			class="ex-opts pressable inline-flex size-12 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-text select-none"
		>
			<Icon name="more" class="size-5" />
		</button>

		<div
			bind:this={menuEl}
			id={menuId}
			popover="auto"
			ontoggle={(event) => {
				if (event.newState === 'open') positionMenu();
			}}
			class="menu-popover m-0 min-w-48 rounded-lg border border-line bg-bg p-1 shadow-lg"
		>
			<button
				type="button"
				disabled={!canMoveUp}
				onclick={() => runAndClose(onMoveUp, true)}
				class="menu-item pressable flex min-h-12 w-full items-center rounded-md px-3 text-left text-base font-medium text-text select-none disabled:opacity-40"
			>
				{w.moveUp}
			</button>
			<button
				type="button"
				disabled={!canMoveDown}
				onclick={() => runAndClose(onMoveDown, true)}
				class="menu-item pressable flex min-h-12 w-full items-center rounded-md px-3 text-left text-base font-medium text-text select-none disabled:opacity-40"
			>
				{w.moveDown}
			</button>
			<button
				type="button"
				onclick={() => runAndClose(onRemoveExercise, false)}
				class="menu-item pressable flex min-h-12 w-full items-center rounded-md px-3 text-left text-base font-medium text-danger select-none"
			>
				{w.removeExercise}
			</button>
		</div>
	</div>

	<div
		aria-hidden="true"
		class="grid items-center gap-1.5 text-xs font-medium text-muted {kind === 'reps'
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
				lastSet={workoutStore.lastSetFor(exerciseId, index)}
				fallback={workoutStore.fallbackRowFor(exerciseId, index)}
				onRemove={() => onRemoveSet(entry.id)}
			/>
		{/each}
	</div>

	<Button variant="quiet" onclick={() => workoutStore.addSet(exerciseId)} class="mt-1 w-full">
		{w.addSet}
	</Button>
</section>

<style>
.menu-popover {
	position: fixed;
	inset: auto;
}

@media (hover: hover) and (pointer: fine) {
	.ex-opts:hover {
		background-color: color-mix(in srgb, var(--color-text) 6%, var(--color-surface));
	}

	.menu-item:not(:disabled):hover {
		background-color: var(--color-surface);
	}
}
</style>
