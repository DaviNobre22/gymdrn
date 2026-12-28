<script lang="ts">
import { tick, untrack } from 'svelte';
import { loadExercises } from '#lib/exercises/library.ts';
import type { ListState } from '#lib/exercises/list-state.ts';
import { createSearch } from '#lib/exercises/search.ts';
import {
	EQUIPMENT,
	type Equipment,
	type Exercise,
	MUSCLES,
	type Muscle,
} from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Select from '#lib/ui/Select.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import VirtualList from '#lib/ui/VirtualList.svelte';

const ROW_HEIGHT = 64;

let {
	title,
	back,
	initial = null,
	addToWorkout = false,
	onSelect,
	selectError = '',
}: {
	title: string;
	back?: { href: string; label: string };
	initial?: ListState | null;
	addToWorkout?: boolean;
	onSelect?: (exercise: Exercise) => void;
	selectError?: string;
} = $props();

let query = $state(untrack(() => initial?.query ?? ''));
let muscle = $state<Muscle | ''>(untrack(() => initial?.muscle ?? ''));
let equipment = $state<Equipment | ''>(untrack(() => initial?.equipment ?? ''));
let exercises = $state.raw<Exercise[]>([]);
let loaded = $state(false);
let failed = $state(false);
let pendingScrollY: number | null = untrack(() => initial?.scrollY ?? null);
let loadRequest = 0;

let shieldEl = $state<HTMLDivElement | undefined>(undefined);
let wrapperEl = $state<HTMLDivElement | undefined>(undefined);
let controlsEl = $state<HTMLDivElement | undefined>(undefined);

export function captureState(): ListState {
	return {
		query,
		muscle,
		equipment,
		scrollY: window.scrollY,
	};
}

export function applyState(state: ListState): void {
	query = state.query;
	muscle = state.muscle;
	equipment = state.equipment;
	pendingScrollY = state.scrollY;
}

const ex = $derived(i18n.messages.exercises);
const muscleNames = $derived(ex.muscleNames);
const equipmentNames = $derived(ex.equipmentNames);
const collator = $derived(new Intl.Collator(i18n.language, { sensitivity: 'base' }));

const muscleOptions = $derived(
	[...MUSCLES]
		.sort((a, b) => collator.compare(muscleNames[a], muscleNames[b]))
		.map((value) => ({ value, label: muscleNames[value] })),
);
const equipmentOptions = $derived(
	[...EQUIPMENT]
		.sort((a, b) => collator.compare(equipmentNames[a], equipmentNames[b]))
		.map((value) => ({ value, label: equipmentNames[value] })),
);

const search = $derived(createSearch(exercises, i18n.language));
const filtered = $derived(
	search({
		query,
		muscle: muscle || null,
		equipment: equipment || null,
	}),
);
const trimmedQuery = $derived(query.trim());

const searchId = $props.id();

function createUrl(name?: string): string {
	const parts: string[] = [];
	if (name) parts.push(`name=${encodeURIComponent(name)}`);
	if (addToWorkout) parts.push('add=1');
	return parts.length > 0 ? `/exercises/new?${parts.join('&')}` : '/exercises/new';
}

function rowMeta(item: Exercise): string {
	const parts: string[] = [];
	if (item.primary.length > 0) {
		parts.push(item.primary.map((m) => muscleNames[m]).join(', '));
	}
	if (item.equipment) parts.push(equipmentNames[item.equipment]);
	if (item.custom) parts.push(ex.custom);
	return parts.join(' · ');
}

function scrollToFirstRow() {
	if (!wrapperEl) return;
	const safeTop = shieldEl?.offsetHeight ?? 0;
	const target = Math.max(0, wrapperEl.getBoundingClientRect().top + window.scrollY - safeTop);
	if (window.scrollY > target) {
		window.scrollTo({ top: target, behavior: 'instant' });
	}
}

function loadList() {
	const request = ++loadRequest;
	failed = false;
	loadExercises()
		.then(async (list) => {
			if (request !== loadRequest) return;
			exercises = list;
			loaded = true;
			if (pendingScrollY !== null) {
				const target = pendingScrollY;
				pendingScrollY = null;
				await tick();
				if (request === loadRequest) {
					window.scrollTo({ top: target, behavior: 'instant' });
				}
			}
		})
		.catch(() => {
			if (request !== loadRequest) return;
			failed = true;
		});
}

$effect(() => {
	loadList();
	return () => {
		loadRequest++;
	};
});

$effect(() => {
	const root = document.documentElement;
	const updatePadding = () => {
		const top = (controlsEl?.offsetHeight ?? 0) + (shieldEl?.offsetHeight ?? 0);
		root.style.scrollPaddingTop = `${top}px`;
	};

	updatePadding();
	const observer = new ResizeObserver(updatePadding);
	if (controlsEl) observer.observe(controlsEl);
	if (shieldEl) observer.observe(shieldEl);

	return () => {
		observer.disconnect();
		root.style.scrollPaddingTop = '';
	};
});
</script>

<div
	bind:this={shieldEl}
	class="safe-top-shield fixed inset-x-0 top-0 z-10 bg-ground"
	aria-hidden="true"
></div>

{#snippet content(item: Exercise)}
	<span class="line-clamp-2 wrap-anywhere text-base leading-[1.15] font-[560]">
		{item[i18n.language]}
	</span>
	<span class="truncate text-[13px] leading-4 text-ink-2">{rowMeta(item)}</span>
{/snippet}

<Screen {title} {back}>
	{#snippet action()}
		<Button variant="quiet" icon href={createUrl()} aria-label={ex.create}>
			<Icon name="plus" />
		</Button>
	{/snippet}

	<div bind:this={wrapperEl} class="-mt-6 flex flex-col">
		<div
			bind:this={controlsEl}
			class="sticky-controls sticky z-10 flex flex-col gap-2 bg-ground py-2"
		>
			<div class="relative">
				<label for={searchId} class="sr-only">{ex.search}</label>
				<input
					id={searchId}
					type="search"
					bind:value={query}
					oninput={scrollToFirstRow}
					placeholder={ex.search}
					autocomplete="off"
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					class="field pl-11"
				>
				<Icon name="search" class="pointer-events-none absolute top-3 left-3 size-6 text-ink-2" />
			</div>

			<div class="grid grid-cols-2 gap-2">
				<Select
					label={ex.muscle}
					bind:value={muscle}
					onchange={scrollToFirstRow}
					options={muscleOptions}
					emptyLabel={ex.any}
					labelInside
				/>
				<Select
					label={ex.equipment}
					bind:value={equipment}
					onchange={scrollToFirstRow}
					options={equipmentOptions}
					emptyLabel={ex.any}
					labelInside
				/>
			</div>

			{#if selectError}
				<p role="alert" class="text-sm text-danger">{selectError}</p>
			{/if}

			<!-- Keeps its place while empty, so the list doesn't jump. -->
			<p role="status" aria-live="polite" class="min-h-4 text-xs leading-4 text-ink-2">
				{loaded ? ex.results(filtered.length) : ''}
			</p>
		</div>

		{#if failed}
			<div class="flex flex-col items-start gap-4 py-4">
				<p class="text-base text-ink-2">{ex.listFailed}</p>
				<Button variant="quiet" onclick={loadList}>{i18n.messages.shell.failed.retry}</Button>
			</div>
		{:else if loaded && filtered.length === 0}
			<div class="flex flex-col items-start gap-4 py-4">
				<p class="text-base text-ink-2">{ex.none}</p>
				{#if trimmedQuery}
					<Button href={createUrl(trimmedQuery)} class="max-w-full py-2 text-center wrap-anywhere">
						{ex.createNamed(trimmedQuery)}
					</Button>
				{/if}
			</div>
		{:else if loaded}
			<VirtualList
				items={filtered}
				itemHeight={ROW_HEIGHT}
				label={title}
				class="rounded-card bg-surface"
			>
				{#snippet row(item, index)}
					{#if onSelect}
						<button
							type="button"
							onclick={() => onSelect(item)}
							class={['exercise-row pressable', index > 0 && 'divided']}
						>
							{@render content(item)}
						</button>
					{:else}
						<a
							href={`/exercises/${encodeURIComponent(item.id)}`}
							class={['exercise-row pressable opens', index > 0 && 'divided']}
						>
							{@render content(item)}
						</a>
					{/if}
				{/snippet}
			</VirtualList>
		{:else}
			<Skeleton class="overflow-hidden rounded-card bg-surface">
				{#each Array.from({ length: 8 }).keys() as index (index)}
					<div class="flex h-16 flex-col justify-center gap-2 px-4">
						<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
						<div class="h-3 w-1/3 rounded-chip bg-fill"></div>
					</div>
				{/each}
			</Skeleton>
		{/if}
	</div>
</Screen>

<style>
.safe-top-shield {
	height: env(safe-area-inset-top);
}

.sticky-controls {
	top: env(safe-area-inset-top);
}

/*
 * The whole row is the button. Its icon (Phosphor) and separator are drawn here, not as elements:
 * up to 30 rows change for every letter typed in the search.
 */
.exercise-row {
	--row-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Cpath d='M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z'/%3E%3C/svg%3E");
	position: relative;
	display: grid;
	grid-template-columns: minmax(0, 1fr) 1.5rem;
	width: 100%;
	height: 100%;
	align-content: center;
	column-gap: 0.75rem;
	row-gap: 0.125rem;
	border-radius: var(--radius-card);
	padding: 0.25rem 1rem;
	text-align: start;
	user-select: none;
}

.exercise-row.opens {
	--row-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Cpath d='M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z'/%3E%3C/svg%3E");
}

.exercise-row::after {
	grid-area: 1 / 2 / span 2;
	align-self: center;
	height: 1.5rem;
	background-color: var(--color-ink-2);
	mask: var(--row-icon) center / contain no-repeat;
	content: "";
}

.exercise-row.divided::before {
	position: absolute;
	inset: 0 0 auto 1rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}

.exercise-row:active {
	background-color: var(--color-fill);
}

.exercise-row:focus-visible {
	outline-offset: -2px;
}

@media (hover: hover) and (pointer: fine) {
	.exercise-row:hover {
		background-color: var(--color-fill);
	}
}
</style>
