<script lang="ts">
import { tick } from 'svelte';
import { loadExercises } from '#lib/exercises/library.ts';
import { type ListState, peekListState, saveListState } from '#lib/exercises/list-state.ts';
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
import { afterNavigate, beforeNavigate } from '$app/navigation';
import { navigating } from '$app/state';
import type { Snapshot } from './$types';

const ROW_HEIGHT = 64;

const remembered = navigating.from?.url.pathname.startsWith('/exercises/') ? peekListState() : null;

let query = $state(remembered?.query ?? '');
let muscle = $state<Muscle | ''>(remembered?.muscle ?? '');
let equipment = $state<Equipment | ''>(remembered?.equipment ?? '');
let exercises = $state.raw<Exercise[]>([]);
let loaded = $state(false);
let failed = $state(false);
let pendingScrollY: number | null = remembered?.scrollY ?? null;
let loadRequest = 0;

let shieldEl = $state<HTMLDivElement | undefined>(undefined);
let wrapperEl = $state<HTMLDivElement | undefined>(undefined);
let controlsEl = $state<HTMLDivElement | undefined>(undefined);

function captureState(): ListState {
	return {
		query,
		muscle,
		equipment,
		scrollY: window.scrollY,
	};
}

function applyState(state: ListState): void {
	query = state.query;
	muscle = state.muscle;
	equipment = state.equipment;
	pendingScrollY = state.scrollY;
}

export const snapshot: Snapshot<ListState> = {
	capture: captureState,
	restore: applyState,
};

beforeNavigate(({ to }) => {
	saveListState(to?.url.pathname.startsWith('/exercises/') ? captureState() : null);
});

afterNavigate(({ from, type }) => {
	if (type === 'link' && !from?.url.pathname.startsWith('/exercises/')) {
		saveListState(null);
	}
});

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
	class="safe-top-shield fixed inset-x-0 top-0 z-10 bg-bg"
	aria-hidden="true"
></div>

<Screen title={i18n.messages.shell.tabs.exercises}>
	{#snippet action()}
		<a
			href="/exercises/new"
			aria-label={ex.create}
			class="new-link pressable inline-flex size-12 items-center justify-center rounded-lg border border-line bg-surface text-text select-none"
		>
			<Icon name="plus" class="size-6" />
		</a>
	{/snippet}

	<div bind:this={wrapperEl} class="-mt-6 flex flex-col">
		<div
			bind:this={controlsEl}
			class="sticky-controls sticky z-10 flex flex-col gap-2 border-b border-line bg-bg py-2"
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
					class="h-12 w-full rounded-lg border border-line bg-surface px-3 text-base text-text placeholder:text-muted"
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

			{#if loaded}
				<p role="status" aria-live="polite" class="text-xs leading-4 text-muted">
					{ex.results(filtered.length)}
				</p>
			{/if}
		</div>

		{#if failed}
			<div class="flex flex-col items-start gap-4 py-4">
				<p class="text-base text-muted">{ex.listFailed}</p>
				<Button variant="quiet" onclick={loadList}>{i18n.messages.shell.failed.retry}</Button>
			</div>
		{:else if loaded && filtered.length === 0}
			<div class="flex flex-col items-start gap-4 py-4">
				<p class="text-base text-muted">{ex.none}</p>
				{#if trimmedQuery}
					<Button
						href={`/exercises/new?name=${encodeURIComponent(trimmedQuery)}`}
						class="max-w-full py-2 text-center wrap-anywhere"
					>
						{ex.createNamed(trimmedQuery)}
					</Button>
				{/if}
			</div>
		{:else if loaded}
			<VirtualList
				items={filtered}
				itemHeight={ROW_HEIGHT}
				key={(item) => item.id}
				label={i18n.messages.shell.tabs.exercises}
			>
				{#snippet row(item)}
					<a
						href={`/exercises/${encodeURIComponent(item.id)}`}
						class="exercise-row pressable flex h-full flex-col justify-center gap-0.5 border-b border-line py-1 text-left select-none"
					>
						<span
							class="line-clamp-2 wrap-anywhere text-base leading-[1.15] font-semibold text-text"
						>
							{item[i18n.language]}
						</span>
						<span class="truncate text-[13px] leading-4 text-muted">{rowMeta(item)}</span>
					</a>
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
		background-color: color-mix(in srgb, var(--color-text) 6%, var(--color-surface));
	}

	.exercise-row:hover {
		background-color: var(--color-surface);
	}
}
</style>
