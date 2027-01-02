<script module lang="ts">
// As soon as this code is here, which is before the tap where it was preloaded: the first list
// then opens with everything read and prepared. If it fails, the screen reads it and says so.
loadPicker()
	.then(({ exercises }) => createSearch(exercises, i18n.language))
	.catch(() => {});
</script>

<script lang="ts">
import { tick, untrack } from 'svelte';
import { COMMON } from '#lib/exercises/common.ts';
import { GROUP_SECTIONS, GROUPS, type Group } from '#lib/exercises/groups.ts';
import type { ListState } from '#lib/exercises/list-state.ts';
import { loadPicker, type PickerData, peekPicker } from '#lib/exercises/picker.ts';
import { picks } from '#lib/exercises/picks.svelte.ts';
import { rankUsed } from '#lib/exercises/rank.ts';
import { createSearch } from '#lib/exercises/search.ts';
import type { Equipment, Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import EquipmentIcon from '#lib/ui/EquipmentIcon.svelte';
import FilterSheet from '#lib/ui/FilterSheet.svelte';
import Icon from '#lib/ui/Icon.svelte';
import MuscleMap from '#lib/ui/MuscleMap.svelte';
import PickBar from '#lib/ui/PickBar.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { SEARCH } from '#lib/ui/search-icon.ts';
import VirtualList from '#lib/ui/VirtualList.svelte';
import '#lib/ui/exercise-row.css';

const ROW_HEIGHT = 72;
/** About where the first row starts on a phone. */
const LIST_TOP = 290;
// Phosphor.
const CHEVRON =
	'M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z';
const CROSS =
	'M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z';
/** The most common in a gym first. */
const EQUIPMENT_ORDER: readonly Equipment[] = [
	'barbell',
	'dumbbell',
	'machine',
	'cable',
	'body-only',
	'kettlebells',
	'ez-bar',
	'bands',
	'medicine-ball',
	'exercise-ball',
	'foam-roll',
	'other',
];
/** The part of the muscle map that shows each group best. */
const GROUP_VIEWS: Record<Group, string> = {
	chest: '40 66 120 80',
	back: '235 72 130 104',
	shoulders: '32 62 136 90',
	abdominals: '45 116 110 104',
	'lower-back': '245 130 110 80',
	traps: '240 46 120 100',
	arms: '10 78 180 130',
	biceps: '26 88 84 70',
	triceps: '226 88 84 70',
	forearms: '10 138 74 72',
	legs: '45 190 110 220',
	quadriceps: '48 200 104 108',
	hamstrings: '248 222 104 88',
	glutes: '248 178 104 70',
	calves: '250 300 100 112',
	adductors: '48 200 104 90',
	abductors: '248 162 104 76',
};

let {
	title,
	back,
	initial = null,
	createQuery = '',
	current = [],
	onSelect,
	selectError = '',
}: {
	title: string;
	back?: { href: string; label: string };
	initial?: ListState | null;
	createQuery?: string;
	/** What the workout or routine already has. */
	current?: readonly string[];
	/** One tapped, or the ones picked in the order they were. */
	onSelect?: (exercises: readonly Exercise[]) => void;
	selectError?: string;
} = $props();

let query = $state(untrack(() => initial?.query ?? ''));
let group = $state<Group | ''>(untrack(() => initial?.group ?? ''));
let equipment = $state<Equipment | ''>(untrack(() => initial?.equipment ?? ''));
// What was read last is on screen from the first frame; `loadList` then checks it.
let data = $state.raw<PickerData | null>(peekPicker());
const loaded = $derived(data !== null);
// As it was when the list opened, so nothing moves under a finger.
const currentAtStart = untrack(() => [...current]);
const used = $derived(rankUsed(data?.recent ?? [], currentAtStart));
let failed = $state(false);
let pendingScrollY: number | null = untrack(() => initial?.scrollY ?? null);
let loadRequest = 0;

let wrapperEl = $state<HTMLDivElement | undefined>(undefined);
let controlsEl = $state<HTMLDivElement | undefined>(undefined);
let searchEl = $state<HTMLInputElement | undefined>(undefined);

export function captureState(): ListState {
	return {
		query,
		group,
		equipment,
		scrollY: window.scrollY,
	};
}

export function applyState(state: ListState): void {
	query = state.query;
	group = state.group;
	equipment = state.equipment;
	pendingScrollY = state.scrollY;
}

const ex = $derived(i18n.exercises);
const muscleNames = $derived(ex.muscleNames);
const equipmentNames = $derived(ex.equipmentNames);
const search = $derived(createSearch(data?.exercises ?? [], i18n.language, [...used, ...COMMON]));
const filtered = $derived(
	search({
		query,
		muscles: group ? GROUPS[group] : null,
		equipment: equipment || null,
	}),
);
const trimmedQuery = $derived(query.trim());
const chosen = $derived(new Set(current));
const picked = $derived(new Map(picks.list.map(({ id }, index) => [id, index + 1])));
const picking = $derived(picked.size > 0);
const sections = $derived.by(() => {
	if (trimmedQuery || group || equipment) return [{ title: '', items: filtered, start: 0 }];
	// `filtered` has the used ones first, then the common ones, then the others.
	const mine = new Set(used);
	const common = new Set(COMMON);
	const firstNotMine = filtered.findIndex(({ id }) => !mine.has(id));
	const afterMine = firstNotMine < 0 ? filtered.length : firstNotMine;
	const firstOther = filtered.findIndex(({ id }) => !mine.has(id) && !common.has(id));
	const afterCommon = firstOther < 0 ? filtered.length : firstOther;
	return [
		{ title: ex.mostUsed, items: filtered.slice(0, afterMine), start: 0 },
		{ title: ex.common, items: filtered.slice(afterMine, afterCommon), start: afterMine },
		{ title: ex.more, items: filtered.slice(afterCommon), start: afterCommon },
	].filter(({ items }) => items.length > 0);
});

let groupSheet = $state<{ open: (opener?: HTMLElement | null) => void } | undefined>(undefined);
let equipmentSheet = $state<typeof groupSheet>(undefined);

function groupName(value: Group): string {
	return value in ex.groupNames
		? ex.groupNames[value as keyof typeof ex.groupNames]
		: muscleNames[value as keyof typeof muscleNames];
}

/** What each option would leave with the search and the other filter as they are. */
function groupSections() {
	const found = search({ query, muscles: null, equipment: equipment || null });
	const option = (value: Group) => {
		const muscles: readonly string[] = GROUPS[value];
		const count = found.filter(({ primary }) => primary.some((m) => muscles.includes(m))).length;
		return { value, label: groupName(value), count };
	};
	return GROUP_SECTIONS.map(({ all, groups }) => ({
		all: all && option(all),
		options: groups.map(option),
	}));
}

function equipmentSections() {
	const found = search({ query, muscles: group ? GROUPS[group] : null, equipment: null });
	const options = EQUIPMENT_ORDER.map((value) => ({
		value,
		label: equipmentNames[value],
		count: found.filter((item) => item.equipment === value).length,
	}));
	return [{ options }];
}

function chooseGroup(next: Group | ''): void {
	group = next;
	scrollToFirstRow();
}

function chooseEquipment(next: Equipment | ''): void {
	equipment = next;
	scrollToFirstRow();
}

const searchId = $props.id();

function createUrl(name?: string): string {
	const parts: string[] = [];
	if (name) parts.push(`name=${encodeURIComponent(name)}`);
	if (createQuery) parts.push(createQuery);
	return parts.length > 0 ? `/exercises/new?${parts.join('&')}` : '/exercises/new';
}

function rowMeta(item: Exercise): string {
	const parts: string[] = [];
	if (item.primary.length > 0) {
		parts.push(item.primary.map((m) => muscleNames[m]).join(', '));
	}
	if (item.equipment) parts.push(equipmentNames[item.equipment]);
	if (item.custom) parts.push(ex.custom);
	if (chosen.has(item.id)) parts.push(ex.added);
	return parts.join(' · ');
}

/** Where the search stops when the page scrolls: under the strip behind the status bar. */
const stuckAt = () => (controlsEl ? Number.parseFloat(getComputedStyle(controlsEl).top) : 0);

function scrollToFirstRow() {
	if (!wrapperEl) return;
	const target = Math.max(0, wrapperEl.getBoundingClientRect().top + window.scrollY - stuckAt());
	if (window.scrollY > target) {
		window.scrollTo({ top: target, behavior: 'instant' });
	}
}

function loadList() {
	const request = ++loadRequest;
	failed = false;
	loadPicker()
		.then(async (latest) => {
			if (request !== loadRequest) return;
			data = latest;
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
			failed = !loaded;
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
		const top = (controlsEl?.offsetHeight ?? 0) + stuckAt();
		root.style.scrollPaddingTop = `${top}px`;
	};

	updatePadding();
	const observer = new ResizeObserver(updatePadding);
	if (controlsEl) observer.observe(controlsEl);

	return () => {
		observer.disconnect();
		root.style.scrollPaddingTop = '';
	};
});
</script>

{#snippet content(item: Exercise)}
	<span class="line-clamp-2 wrap-anywhere text-base leading-[1.15] font-[560]">
		{item[i18n.language]}
	</span>
	<span class="truncate text-[13px] leading-4 text-ink-2">{rowMeta(item)}</span>
{/snippet}

{#snippet filter(label: string, choice: string, sheet: typeof groupSheet, clear: () => void)}
	<div class="relative min-w-0">
		<button
			type="button"
			aria-haspopup="dialog"
			aria-label={choice ? `${label}: ${choice}` : label}
			data-chosen={choice ? '' : undefined}
			onclick={(event) => sheet?.open(event.currentTarget)}
			class={['chip pressable w-full bg-surface', choice ? 'pr-11' : 'pr-10']}
		>
			<span class="truncate">{choice || label}</span>
			{#if !choice}
				<Icon path={CHEVRON} class="absolute right-3 size-5 text-ink-2" />
			{/if}
		</button>
		{#if choice}
			<button
				type="button"
				aria-label={ex.clear(label)}
				onclick={(event) => {
					const opener = event.currentTarget.parentElement?.querySelector('button');
					clear();
					opener?.focus({ preventScroll: true });
				}}
				class="chip-clear absolute flex items-center justify-center"
			>
				<Icon path={CROSS} class="size-5" />
			</button>
		{/if}
	</div>
{/snippet}

<Screen {title} {back}>
	{#snippet action()}
		<Button variant="quiet" icon href={createUrl()} aria-label={ex.create}>
			<Icon name="plus" />
		</Button>
	{/snippet}

	<div bind:this={wrapperEl} class="-mt-5 flex flex-col">
		<div
			bind:this={controlsEl}
			class="sticky-controls sticky z-10 flex flex-col gap-2 bg-ground py-2"
		>
			<div class="relative">
				<label for={searchId} class="sr-only">{ex.search}</label>
				<input
					bind:this={searchEl}
					id={searchId}
					type="search"
					bind:value={query}
					oninput={scrollToFirstRow}
					placeholder={ex.search}
					autocomplete="off"
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					class={['field pl-11', query.length > 0 && 'pr-12']}
				>
				<Icon path={SEARCH} class="pointer-events-none absolute top-3 left-3 size-6 text-ink-2" />
				{#if query.length > 0}
					<button
						type="button"
						aria-label={ex.clearSearch}
						onclick={() => {
							query = '';
							scrollToFirstRow();
							searchEl?.focus({ preventScroll: true });
						}}
						class="chip-clear search-clear pressable absolute top-0 right-0 flex h-12 w-12 items-center justify-center rounded-control"
					>
						<Icon path={CROSS} class="size-5" />
					</button>
				{/if}
			</div>

			<div class="grid grid-cols-2 gap-2">
				{@render filter(ex.muscle, group && groupName(group), groupSheet, () => chooseGroup(''))}
				{@render filter(ex.equipment, equipment && equipmentNames[equipment], equipmentSheet, () =>
					chooseEquipment(''),
				)}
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
			<div class="flex flex-col gap-5">
				{#each sections as { title: heading, items, start } (heading)}
					<section class="flex flex-col gap-2" aria-label={heading || title}>
						{#if heading}
							<h2 class="px-1 text-sm leading-5 font-semibold text-ink-2">{heading}</h2>
						{/if}
						<VirtualList
							{items}
							itemHeight={ROW_HEIGHT}
							top={LIST_TOP + start * ROW_HEIGHT}
							label={heading || title}
							class="rounded-card bg-surface"
						>
							{#snippet row(item, index)}
								{#if onSelect}
									<button
										type="button"
										disabled={picking && chosen.has(item.id)}
										aria-pressed={picking && !chosen.has(item.id) ? picked.has(item.id) : undefined}
										onclick={() => (picking ? picks.toggle(item) : onSelect([item]))}
										class={[
											'exercise-row pressable picks',
											index > 0 && 'divided',
											chosen.has(item.id) ? 'added' : picking && 'picking',
										]}
									>
										{@render content(item)}
									</button>
									{#if !chosen.has(item.id)}
										<label class="exercise-pick" data-order={picked.get(item.id)}>
											<input
												type="checkbox"
												class="absolute inset-0 opacity-0"
												checked={picked.has(item.id)}
												onchange={() => picks.toggle(item)}
												aria-label={ex.pick(item[i18n.language])}
											>
										</label>
									{/if}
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
					</section>
				{/each}
			</div>
		{:else}
			<Skeleton>
				<div class="mb-2 flex h-5 items-center px-1">
					<div class="h-3 w-28 rounded-chip bg-fill"></div>
				</div>
				<div class="overflow-hidden rounded-card bg-surface">
					{#each Array.from({ length: 8 }).keys() as index (index)}
						<div class="flex h-[72px] flex-col justify-center gap-2 px-4">
							<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
							<div class="h-3 w-1/3 rounded-chip bg-fill"></div>
						</div>
					{/each}
				</div>
			</Skeleton>
		{/if}
	</div>

	<FilterSheet
		bind:this={groupSheet}
		title={ex.muscle}
		sections={groupSections}
		value={group}
		onchoose={chooseGroup}
	>
		{#snippet picture(value)}
			<MuscleMap primary={GROUPS[value]} view={GROUP_VIEWS[value]} />
		{/snippet}
	</FilterSheet>
	<FilterSheet
		bind:this={equipmentSheet}
		title={ex.equipment}
		sections={equipmentSections}
		value={equipment}
		onchoose={chooseEquipment}
	>
		{#snippet picture(value)}
			<EquipmentIcon of={value} />
		{/snippet}
	</FilterSheet>
</Screen>

{#if onSelect && picking}
	<PickBar onAdd={onSelect} />
{/if}

<style>
.chip-clear {
	inset: 0 0 0 auto;
	width: 3rem;
	color: var(--color-on-primary);
}

.chip-clear.search-clear {
	color: var(--color-ink-2);
}

.sticky-controls {
	top: var(--top-strip);
}
</style>
