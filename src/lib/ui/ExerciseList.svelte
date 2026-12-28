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
	const nav = document.querySelector('nav');
	const updatePadding = () => {
		const top = (controlsEl?.offsetHeight ?? 0) + (shieldEl?.offsetHeight ?? 0);
		const bottom = nav?.offsetHeight ?? 0;
		root.style.scrollPaddingTop = `${top}px`;
		root.style.scrollPaddingBottom = `${bottom}px`;
	};

	updatePadding();
	const observer = new ResizeObserver(updatePadding);
	if (controlsEl) observer.observe(controlsEl);
	if (shieldEl) observer.observe(shieldEl);
	if (nav) observer.observe(nav);

	return () => {
		observer.disconnect();
		root.style.scrollPaddingTop = '';
		root.style.scrollPaddingBottom = '';
	};
});
</script>

<div
	bind:this={shieldEl}
	class="safe-top-shield fixed inset-x-0 top-0 z-10 bg-ground"
	aria-hidden="true"
></div>

<Screen {title} {back}>
	{#snippet action()}
		<a
			href={createUrl()}
			aria-label={ex.create}
			class="new-link pressable inline-flex size-12 items-center justify-center rounded-control border border-line bg-fill text-ink select-none"
		>
			<Icon name="plus" class="size-6" />
		</a>
	{/snippet}

	<div bind:this={wrapperEl} class="-mt-6 flex flex-col">
		<div
			bind:this={controlsEl}
			class="sticky-controls sticky z-10 flex flex-col gap-2 border-b border-line bg-ground py-2"
		>
			<div>
				<label for={searchId} class="sr-only">{ex.search}</label>
				<input
					id={searchId}
					type="search"
					bind:value={query}
					oninput={scrollToFirstRow}
					placeholder={ex.search}
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					class="h-12 w-full rounded-control border border-line bg-fill px-3 text-base text-ink placeholder:text-ink-2"
				>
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

			{#if loaded}
				<p role="status" aria-live="polite" class="text-xs leading-4 text-ink-2">
					{ex.results(filtered.length)}
				</p>
			{/if}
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
			<VirtualList items={filtered} itemHeight={ROW_HEIGHT} key={(item) => item.id} label={title}>
				{#snippet row(item)}
					{#if onSelect}
						<button
							type="button"
							onclick={() => onSelect(item)}
							class="exercise-row pressable flex h-full w-full flex-col justify-center gap-0.5 border-b border-line py-1 text-left select-none"
						>
							<span
								class="line-clamp-2 wrap-anywhere text-base leading-[1.15] font-semibold text-ink"
							>
								{item[i18n.language]}
							</span>
							<span class="truncate text-[13px] leading-4 text-ink-2">{rowMeta(item)}</span>
						</button>
					{:else}
						<a
							href={`/exercises/${encodeURIComponent(item.id)}`}
							class="exercise-row pressable flex h-full flex-col justify-center gap-0.5 border-b border-line py-1 text-left select-none"
						>
							<span
								class="line-clamp-2 wrap-anywhere text-base leading-[1.15] font-semibold text-ink"
							>
								{item[i18n.language]}
							</span>
							<span class="truncate text-[13px] leading-4 text-ink-2">{rowMeta(item)}</span>
						</a>
					{/if}
				{/snippet}
			</VirtualList>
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

@media (hover: hover) and (pointer: fine) {
	.new-link:hover {
		background-color: color-mix(in srgb, var(--color-ink) 6%, var(--color-fill));
	}

	.exercise-row:hover {
		background-color: var(--color-fill);
	}
}
</style>
