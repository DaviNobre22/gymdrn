<script lang="ts">
import { tick } from 'svelte';
import { loadExercises } from '#lib/exercises/library.ts';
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
import VirtualList from '#lib/ui/VirtualList.svelte';
import type { Snapshot } from './$types';

const ROW_HEIGHT = 76;

let query = $state('');
let muscle = $state<Muscle | ''>('');
let equipment = $state<Equipment | ''>('');
let exercises = $state.raw<Exercise[]>([]);
let loaded = $state(false);
let failed = $state(false);
let pendingScrollY: number | null = null;

export const snapshot: Snapshot<{
	query: string;
	muscle: Muscle | '';
	equipment: Equipment | '';
	scrollY: number;
}> = {
	capture: () => ({
		query,
		muscle,
		equipment,
		scrollY: window.scrollY,
	}),
	restore: (saved) => {
		query = saved.query;
		muscle = saved.muscle;
		equipment = saved.equipment;
		pendingScrollY = saved.scrollY;
	},
};

const ex = $derived(i18n.messages.exercises);
const muscleNames = $derived(ex.muscleNames);
const equipmentNames = $derived(ex.equipmentNames);
const collator = $derived(new Intl.Collator(i18n.language, { sensitivity: 'base' }));

const sortedMuscles = $derived(
	[...MUSCLES].sort((a, b) => collator.compare(muscleNames[a], muscleNames[b])),
);
const sortedEquipment = $derived(
	[...EQUIPMENT].sort((a, b) => collator.compare(equipmentNames[a], equipmentNames[b])),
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

const uid = $props.id();
const searchId = `${uid}-search`;
const muscleId = `${uid}-muscle`;
const equipmentId = `${uid}-equipment`;

function rowMeta(item: Exercise): string {
	const parts: string[] = [];
	if (item.primary.length > 0) {
		parts.push(item.primary.map((m) => muscleNames[m]).join(', '));
	}
	if (item.equipment) parts.push(equipmentNames[item.equipment]);
	if (item.custom) parts.push(ex.custom);
	return parts.join(' · ');
}

$effect(() => {
	let active = true;
	loadExercises()
		.then(async (list) => {
			if (!active) return;
			exercises = list;
			loaded = true;
			failed = false;
			if (pendingScrollY !== null) {
				const target = pendingScrollY;
				pendingScrollY = null;
				await tick();
				if (active) window.scrollTo({ top: target, behavior: 'instant' });
			}
		})
		.catch(() => {
			if (!active) return;
			failed = true;
		});
	return () => {
		active = false;
	};
});
</script>

<div class="safe-top-shield fixed inset-x-0 top-0 z-10 bg-bg" aria-hidden="true"></div>

<Screen title={i18n.messages.shell.tabs.exercises}>
	<div class="-mt-2 flex flex-wrap items-center justify-between gap-2">
		<Button variant="quiet" href="/exercises/new" class="min-h-12">
			<Icon name="plus" class="size-5" />
			<span>{ex.create}</span>
		</Button>
	</div>

	<div
		class="sticky-controls sticky z-10 -mx-1 flex flex-col gap-3 border-b border-line bg-bg px-1 py-3"
	>
		<div class="flex flex-col gap-1">
			<label for={searchId} class="sr-only">{ex.search}</label>
			<input
				id={searchId}
				type="search"
				bind:value={query}
				placeholder={ex.search}
				autocomplete="off"
				autocapitalize="none"
				spellcheck="false"
				class="min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-base text-text placeholder:text-muted"
			>
		</div>

		<div class="grid grid-cols-2 gap-2">
			<div class="flex flex-col gap-1">
				<label for={muscleId} class="text-xs font-semibold text-muted">{ex.muscle}</label>
				<select
					id={muscleId}
					bind:value={muscle}
					class="min-h-12 w-full min-w-0 rounded-lg border border-line bg-surface px-2.5 text-base text-text"
				>
					<option value="">{ex.any}</option>
					{#each sortedMuscles as item (item)}
						<option value={item}>{muscleNames[item]}</option>
					{/each}
				</select>
			</div>

			<div class="flex flex-col gap-1">
				<label for={equipmentId} class="text-xs font-semibold text-muted">{ex.equipment}</label>
				<select
					id={equipmentId}
					bind:value={equipment}
					class="min-h-12 w-full min-w-0 rounded-lg border border-line bg-surface px-2.5 text-base text-text"
				>
					<option value="">{ex.any}</option>
					{#each sortedEquipment as item (item)}
						<option value={item}>{equipmentNames[item]}</option>
					{/each}
				</select>
			</div>
		</div>

		{#if loaded}
			<p role="status" aria-live="polite" class="text-sm text-muted">
				{ex.results(filtered.length)}
			</p>
		{/if}
	</div>

	{#if failed}
		<p class="text-base text-muted">{i18n.messages.shell.failed.text}</p>
	{:else if loaded && filtered.length === 0}
		<div class="flex flex-col items-start gap-4 py-4">
			<p class="text-base text-muted">{ex.none}</p>
			{#if trimmedQuery}
				<Button href={`/exercises/new?name=${encodeURIComponent(trimmedQuery)}`}>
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
					class="exercise-row pressable flex h-full flex-col justify-center gap-1 border-b border-line px-1 py-1.5 text-left select-none"
				>
					<span class="line-clamp-2 text-base leading-[1.2] font-semibold text-text">
						{item[i18n.language]}
					</span>
					<span class="truncate text-sm leading-tight text-muted">
						{rowMeta(item)}
					</span>
				</a>
			{/snippet}
		</VirtualList>
	{/if}
</Screen>

<style>
.safe-top-shield {
	height: env(safe-area-inset-top);
}

.sticky-controls {
	top: env(safe-area-inset-top);
}

@media (hover: hover) and (pointer: fine) {
	.exercise-row:hover {
		background-color: var(--color-surface);
	}
}
</style>
