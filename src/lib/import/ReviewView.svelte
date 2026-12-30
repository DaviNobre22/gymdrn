<script module lang="ts">
export type GroupKey = 'own' | 'matched' | 'alreadyOwn';
</script>

<script lang="ts">
import { tick } from 'svelte';
import { formatDate } from '#lib/history/format.ts';
import type { ImportMessages } from '#lib/i18n/import.ts';
import type { Language } from '#lib/i18n/language.ts';
import Button from '#lib/ui/Button.svelte';
import '#lib/ui/exercise-row.css';
import type { HevyFile } from './hevy';
import type { ReviewRow } from './review';

const PREVIEW_COUNT = 4;
const EXPAND_ABOVE = 6;

let {
	messages,
	language,
	file,
	workouts,
	sets,
	from,
	to,
	rows,
	expanded,
	saving,
	showImporting,
	saveFailed,
	onOpenRow,
	onExpand,
	onImport,
}: {
	messages: ImportMessages;
	language: Language;
	file: HevyFile;
	workouts: number;
	sets: number;
	from: number | null;
	to: number | null;
	rows: readonly ReviewRow[];
	expanded: Record<GroupKey, boolean>;
	saving: boolean;
	showImporting: boolean;
	saveFailed: boolean;
	onOpenRow: (row: ReviewRow, opener: HTMLButtonElement) => void;
	onExpand: (key: GroupKey) => void;
	onImport: () => void;
} = $props();

const uid = $props.id();
const staysId = `${uid}-stays`;
const rowButtons = new Map<string, HTMLButtonElement>();
let barEl = $state<HTMLDivElement | undefined>(undefined);

export function focusRow(name: string): boolean {
	const button = rowButtons.get(name);
	if (!button) return false;
	button.focus();
	return true;
}

function trackRow(name: string) {
	return (node: HTMLButtonElement) => {
		rowButtons.set(name, node);
		return () => {
			if (rowButtons.get(name) === node) rowButtons.delete(name);
		};
	};
}

$effect(() => {
	const root = document.documentElement;
	const el = barEl;
	if (!el) return;
	const update = () => {
		root.style.scrollPaddingBottom = `calc(var(--tab-bar-space) + var(--toast-space, 0rem) + var(--problem-space, 0rem) + var(--rest-space, 0rem) + ${el.offsetHeight}px + 0.75rem)`;
	};
	update();
	const observer = new ResizeObserver(update);
	observer.observe(el);
	return () => {
		observer.disconnect();
		root.style.scrollPaddingBottom = '';
	};
});

const alreadyCount = $derived(file.workouts.length - workouts);

const dateRange = $derived.by(() => {
	if (from === null || to === null) return '';
	const start = formatDate(from, language);
	const end = formatDate(to, language);
	return start === end ? start : `${start} – ${end}`;
});

const groups = $derived(
	[
		{
			key: 'own' as const,
			items: rows.filter((row) => row.exercise === null),
			text: messages.groups.own,
		},
		{
			key: 'matched' as const,
			items: rows.filter((row) => row.exercise !== null && !row.exercise.custom),
			text: messages.groups.matched,
		},
		{
			key: 'alreadyOwn' as const,
			items: rows.filter((row) => row.exercise?.custom),
			text: messages.groups.alreadyOwn,
		},
	]
		.filter((group) => group.items.length > 0)
		.map((group) => {
			const visible =
				expanded[group.key] || group.items.length <= EXPAND_ABOVE
					? group.items
					: group.items.slice(0, PREVIEW_COUNT);
			return {
				...group,
				headingId: `${uid}-${group.key}`,
				visible,
				hiddenCount: group.items.length - visible.length,
			};
		}),
);

const staysItems = $derived.by(() => {
	const { left } = file;
	const items: string[] = [];
	if (left.warmups > 0) items.push(messages.left.warmups(left.warmups));
	if (left.notes > 0) items.push(messages.left.notes(left.notes));
	if (left.descriptions > 0) items.push(messages.left.descriptions(left.descriptions));
	if (left.supersets > 0) items.push(messages.left.supersets(left.supersets));
	if (left.efforts > 0) items.push(messages.left.efforts(left.efforts));
	if (left.distances > 0) items.push(messages.left.distances(left.distances));
	if (left.sets > 0) items.push(messages.left.sets(left.sets));
	if (left.weights > 0) items.push(messages.left.weights(left.weights));
	if (left.times > 0) items.push(messages.left.times(left.times));
	return items;
});

function rowMeta(row: ReviewRow): string {
	if (row.exercise === null) return messages.yourOwn;
	if (row.exercise[language] === row.name) return messages.sameName;
	return messages.hevyName(row.name);
}

async function handleShowAll(key: GroupKey, fifthName: string | undefined): Promise<void> {
	onExpand(key);
	await tick();
	if (fifthName) rowButtons.get(fifthName)?.focus();
}
</script>

<div class="flex flex-col gap-6">
	<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
		<div class="summary-grid grid gap-2">
			<div class="flex min-w-0 flex-col">
				<span class="text-2xl leading-tight font-bold tracking-tight text-ink tabular-nums">
					{messages.formatCount(workouts)}
				</span>
				<span class="text-sm text-ink-2">{messages.workoutsLabel(workouts)}</span>
			</div>
			<div class="flex min-w-0 flex-col">
				<span class="text-2xl leading-tight font-bold tracking-tight text-ink tabular-nums">
					{messages.formatCount(sets)}
				</span>
				<span class="text-sm text-ink-2">{messages.setsLabel(sets)}</span>
			</div>
			<div class="flex min-w-0 flex-col">
				<span class="text-2xl leading-tight font-bold tracking-tight text-ink tabular-nums">
					{messages.formatCount(rows.length)}
				</span>
				<span class="text-sm text-ink-2">{messages.exercisesLabel(rows.length)}</span>
			</div>
		</div>
		{#if dateRange}
			<p class="text-sm text-ink-2">{dateRange}</p>
		{/if}
		{#if alreadyCount > 0}
			<p class="text-sm text-ink-2">{messages.alreadyInApp(alreadyCount)}</p>
		{/if}
		{#if staysItems.length > 0}
			<p class="text-sm text-ink-2">{messages.someStays}</p>
		{/if}
	</div>

	{#each groups as group (group.key)}
		<section aria-labelledby={group.headingId} class="flex flex-col gap-2">
			<div class="flex flex-col gap-1 px-1">
				<h2 id={group.headingId} class="text-lg font-bold tracking-tight text-ink">
					{group.text.title(group.items.length)}
				</h2>
				<p class="text-sm text-ink-2">{group.text.hint}</p>
			</div>

			<ul class="rounded-card bg-surface">
				{#each group.visible as row, index (row.name)}
					<li>
						<button
							type="button"
							{@attach trackRow(row.name)}
							aria-disabled={saving || undefined}
							onclick={(event) => {
								if (saving) return;
								onOpenRow(row, event.currentTarget);
							}}
							class={['exercise-row review-row pressable opens min-h-16', index > 0 && 'divided']}
						>
							<span class="wrap-anywhere text-base leading-[1.15] font-[560] text-ink">
								{row.exercise ? row.exercise[language] : row.name}
							</span>
							<span
								class="flex min-w-0 items-baseline justify-between gap-2 text-[13px] leading-4 text-ink-2"
							>
								<span class="min-w-0 truncate">{rowMeta(row)}</span>
								<span class="shrink-0 whitespace-nowrap tabular-nums">
									{messages.setCount(row.sets)}
								</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>

			{#if group.hiddenCount > 0}
				<Button
					variant="quiet"
					onclick={() => void handleShowAll(group.key, group.items[PREVIEW_COUNT]?.name)}
					class="w-full"
				>
					{messages.showAll(group.items.length)}
				</Button>
			{/if}
		</section>
	{/each}

	{#if staysItems.length > 0}
		<section aria-labelledby={staysId} class="flex flex-col gap-2">
			<h2 id={staysId} class="px-1 text-lg font-bold tracking-tight text-ink">
				{messages.staysTitle}
			</h2>
			<ul class="flex flex-col gap-2 rounded-card bg-surface p-4 text-sm text-ink-2">
				{#each staysItems as item (item)}
					<li>{item}</li>
				{/each}
			</ul>
		</section>
	{/if}

	<div bind:this={barEl} class="import-bar flex flex-col gap-2">
		{#if saveFailed}
			<p role="alert" class="rounded-card bg-surface px-4 py-3 text-sm text-danger">
				{messages.saveFailed}
			</p>
		{:else}
			<p class="text-center text-sm text-ink-2">{messages.cantUndo}</p>
		{/if}
		<Button
			variant="primary"
			aria-disabled={saving || undefined}
			onclick={() => {
				if (saving) return;
				onImport();
			}}
			class="w-full"
		>
			{showImporting ? messages.importing : messages.importButton(workouts)}
		</Button>
	</div>
</div>

<style>
.summary-grid {
	grid-template-columns: repeat(3, minmax(0, 1fr));
}

.review-row {
	height: auto;
	padding-block: 0.75rem;
}

.import-bar {
	position: sticky;
	bottom: calc(var(--tab-bar-space) + var(--rest-space, 0rem));
	z-index: 9;
	padding-top: 0.75rem;
	padding-bottom: 0.75rem;
}

.import-bar::before {
	position: absolute;
	top: -0.75rem;
	right: calc(-1 * (env(safe-area-inset-right) + 1rem));
	bottom: calc(-1 * (var(--tab-bar-space) + var(--rest-space, 0rem)));
	left: calc(-1 * (env(safe-area-inset-left) + 1rem));
	z-index: -1;
	pointer-events: none;
	background: linear-gradient(to bottom, transparent, var(--color-ground) 1.25rem);
	content: "";
}
</style>
