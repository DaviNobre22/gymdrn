<script lang="ts">
import { tick } from 'svelte';
import { createSearch } from '#lib/exercises/search.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import type { ImportMessages } from '#lib/i18n/import.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { Language } from '#lib/i18n/language.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { closestFirst, type ReviewRow } from './review';

const MAX_RESULTS = 20;

let {
	messages,
	language,
	exercises,
	row,
	onPick,
	onClosed,
}: {
	messages: ImportMessages;
	language: Language;
	exercises: readonly Exercise[];
	row: ReviewRow | null;
	onPick: (hevyName: string, exerciseId: string | null) => void;
	onClosed: (hevyName: string) => void;
} = $props();

let sheetRef = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let hostEl = $state<HTMLDivElement | undefined>(undefined);
let searchEl = $state<HTMLInputElement | undefined>(undefined);
let searchLibraryBtn = $state<HTMLElement | undefined>(undefined);
let searching = $state(false);
let query = $state('');
let openFor: string | null = null;
let lastRow = $state.raw<ReviewRow | null>(null);
const displayRow = $derived(row ?? lastRow);
const optionEls = new Map<string, HTMLButtonElement>();

const OWN_KEY = '__own__';

export function open(hevyName: string, opener?: HTMLElement | null): void {
	openFor = hevyName;
	// The effect below doesn't run again for a row that hasn't changed.
	lastRow = row;
	searching = false;
	query = '';
	sheetRef?.open(opener);
}

export function close(): void {
	sheetRef?.close();
}

$effect(() => {
	if (row) lastRow = row;
});

$effect(() => {
	const dialog = hostEl?.querySelector('dialog');
	if (!dialog) return;
	const handleClose = () => {
		if (openFor === null) return;
		const name = openFor;
		openFor = null;
		onClosed(name);
	};
	const handleTransitionEnd = (event: TransitionEvent) => {
		if (event.target !== dialog || dialog.open) return;
		if (event.propertyName === 'transform' || event.propertyName === 'opacity') {
			lastRow = null;
		}
	};
	dialog.addEventListener('close', handleClose);
	dialog.addEventListener('transitionend', handleTransitionEnd);
	return () => {
		dialog.removeEventListener('close', handleClose);
		dialog.removeEventListener('transitionend', handleTransitionEnd);
	};
});

function trackOption(key: string) {
	return (node: HTMLButtonElement) => {
		optionEls.set(key, node);
		return () => {
			if (optionEls.get(key) === node) optionEls.delete(key);
		};
	};
}

const sameKind = $derived(
	displayRow ? exercises.filter((item) => item.kind === displayRow.kind) : [],
);
const search = $derived(createSearch(sameKind, language));
const allResults = $derived.by(() => {
	if (!searching) return [];
	const found = search({ query, muscles: null, equipment: null });
	if (!displayRow || query.trim() !== '') return found;
	return closestFirst(displayRow.name, found);
});
const visibleResults = $derived(
	allResults.slice(0, MAX_RESULTS).map((item) => ({ item, meta: resultMeta(item) })),
);

const suggestionPressed = $derived(
	!!displayRow?.suggestion && displayRow.exercise?.id === displayRow.suggestion.id,
);

// This name's own exercise is the last option, unless it is the suggestion already.
const ownId = $derived(displayRow?.own?.id);
const showOwn = $derived(!ownId || ownId !== displayRow?.suggestion?.id);
const ownPressed = $derived(!displayRow?.exercise || displayRow.exercise.id === ownId);

const showPickedSeparately = $derived(
	displayRow?.exercise !== null &&
		displayRow?.exercise !== undefined &&
		displayRow.exercise.id !== displayRow.suggestion?.id &&
		displayRow.exercise.id !== ownId,
);

const exMessages = $derived(i18n.messages.exercises);

function resultMeta(item: Exercise): string {
	const parts: string[] = [];
	if (item.primary.length > 0) {
		parts.push(item.primary.map((muscle) => exMessages.muscleNames[muscle]).join(', '));
	}
	if (item.equipment) parts.push(exMessages.equipmentNames[item.equipment]);
	if (item.custom) parts.push(exMessages.custom);
	return parts.join(' · ');
}

async function startSearch(): Promise<void> {
	searching = true;
	query = '';
	await tick();
	searchEl?.focus({ preventScroll: true });
}

async function leaveSearch(): Promise<void> {
	searching = false;
	query = '';
	await tick();
	searchLibraryBtn?.focus({ preventScroll: true });
}

async function chooseFromSearch(item: Exercise): Promise<void> {
	if (!row) return;
	onPick(row.name, item.id);
	searching = false;
	query = '';
	await tick();
	optionEls.get(item.id)?.focus({ preventScroll: true });
}

function pickOption(id: string | null): void {
	if (!row) return;
	onPick(row.name, id);
}
</script>

<div bind:this={hostEl} class="contents">
	<Sheet bind:this={sheetRef} title={displayRow?.name ?? ''}>
		{#if displayRow}
			<div class={['flex flex-col gap-4', searching && 'searching']}>
				<p class="-mt-2 text-sm text-ink-2">{messages.sheet.setsInHevy(displayRow.sets)}</p>

				{#if searching}
					<div class="search-bar">
						<div class="relative">
							<input
								bind:this={searchEl}
								type="search"
								bind:value={query}
								aria-label={messages.sheet.searchLabel}
								placeholder={messages.sheet.searchLabel}
								autocomplete="off"
								autocapitalize="none"
								autocorrect="off"
								spellcheck="false"
								class="field pl-11"
							>
							<Icon
								name="search"
								class="pointer-events-none absolute top-3 left-3 size-6 text-ink-2"
							/>
						</div>
					</div>

					<div class="flex flex-col gap-2">
						{#if allResults.length === 0}
							<p class="py-2 text-sm text-ink-2">{messages.sheet.noResults}</p>
						{:else}
							<ul class="flex flex-col rounded-card bg-surface">
								{#each visibleResults as { item, meta }, index (item.id)}
									<li>
										<button
											type="button"
											onclick={() => void chooseFromSearch(item)}
											class={[
												'result-row pressable flex min-h-14 w-full flex-col justify-center gap-0.5 rounded-card px-4 py-2 text-start',
												index > 0 && 'divided',
											]}
										>
											<span class="wrap-anywhere text-base leading-[1.15] font-[560] text-ink">
												{item[language]}
											</span>
											{#if meta}
												<span class="truncate text-[13px] leading-4 text-ink-2">{meta}</span>
											{/if}
										</button>
									</li>
								{/each}
							</ul>
							{#if allResults.length > MAX_RESULTS}
								<p class="px-1 text-sm text-ink-2">{messages.sheet.moreResults}</p>
							{/if}
						{/if}
					</div>
				{:else}
					<div class="flex flex-col gap-2">
						{#if displayRow.suggestion}
							<button
								type="button"
								{@attach trackOption(displayRow.suggestion.id)}
								aria-pressed={suggestionPressed}
								onclick={() => displayRow.suggestion && pickOption(displayRow.suggestion.id)}
								class={[
									'option pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-control border px-4 py-3 text-start',
									suggestionPressed
										? 'option-selected text-ink'
										: 'border-line bg-surface text-ink',
								]}
							>
								<span class="min-w-0 flex-1">
									<span class="block wrap-anywhere text-base leading-[1.15] font-[560]">
										{displayRow.suggestion[language]}
									</span>
									{#if displayRow.suggestion.custom}
										<span class="option-hint block text-[13px] leading-4 text-ink-2">
											{messages.yourOwn}
										</span>
									{/if}
								</span>
								{#if suggestionPressed}
									<span class="check-icon"><Icon name="check" class="size-5" /></span>
								{/if}
							</button>
						{/if}

						{#if showPickedSeparately && displayRow.exercise}
							<button
								type="button"
								{@attach trackOption(displayRow.exercise.id)}
								aria-pressed={true}
								onclick={() => displayRow.exercise && pickOption(displayRow.exercise.id)}
								class="option option-selected pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-control border px-4 py-3 text-start text-ink"
							>
								<span class="min-w-0 flex-1">
									<span class="block wrap-anywhere text-base leading-[1.15] font-[560]">
										{displayRow.exercise[language]}
									</span>
									{#if displayRow.exercise.custom}
										<span class="option-hint block text-[13px] leading-4 text-ink-2">
											{messages.yourOwn}
										</span>
									{/if}
								</span>
								<span class="check-icon"><Icon name="check" class="size-5" /></span>
							</button>
						{/if}

						{#if showOwn}
							<button
								type="button"
								{@attach trackOption(ownId ?? OWN_KEY)}
								aria-pressed={ownPressed}
								onclick={() => pickOption(null)}
								class={[
									'option pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-control border px-4 py-3 text-start',
									ownPressed ? 'option-selected text-ink' : 'border-line bg-surface text-ink',
								]}
							>
								<span class="min-w-0 flex-1">
									<span class="block wrap-anywhere text-base leading-[1.15] font-[560]">
										{messages.sheet.keepOwn}
									</span>
									<span class="option-hint block text-[13px] leading-4 text-ink-2">
										{displayRow.own && displayRow.own[language] !== displayRow.name
											? displayRow.own[language]
											: messages.sheet.keepOwnHint}
									</span>
								</span>
								{#if ownPressed}
									<span class="check-icon"><Icon name="check" class="size-5" /></span>
								{/if}
							</button>
						{/if}
					</div>

					<Button
						variant="quiet"
						bind:element={searchLibraryBtn}
						onclick={() => void startSearch()}
						class="w-full"
					>
						{messages.sheet.searchLibrary}
					</Button>
				{/if}

				{#if searching}
					<div class="search-footer">
						<Button variant="quiet" onclick={() => void leaveSearch()} class="w-full">
							{messages.sheet.back}
						</Button>
					</div>
				{:else}
					<Button variant="primary" onclick={() => sheetRef?.close()} class="w-full shrink-0">
						{messages.sheet.done}
					</Button>
				{/if}
			</div>
		{/if}
	</Sheet>
</div>

<style>
.searching {
	min-height: calc(85dvh - 6rem);
}

.search-bar {
	position: sticky;
	top: -0.5rem;
	z-index: 1;
	margin: -0.5rem -1rem;
	padding: 0.5rem 1rem;
	background-color: var(--color-glass-solid);
}

.option-selected {
	border-color: var(--color-accent);
	background-color: var(--color-accent-soft);
}

.option-hint {
	margin-top: 0.125rem;
}

.check-icon {
	display: flex;
	flex-shrink: 0;
	color: var(--color-accent);
}

.search-footer {
	margin-top: auto;
	flex-shrink: 0;
}

.result-row {
	position: relative;
}

.result-row.divided::before {
	position: absolute;
	inset: 0 0 auto 1rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}

.result-row:active,
.option:not([aria-pressed="true"]):active {
	background-color: var(--color-fill);
}

.result-row:focus-visible {
	outline-offset: -2px;
}

@media (hover: hover) and (pointer: fine) {
	.result-row:hover,
	.option:not([aria-pressed="true"]):hover {
		background-color: var(--color-fill);
	}
}
</style>
