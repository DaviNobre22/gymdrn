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
import type { ReviewRow } from './review';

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
let searching = $state(false);
let query = $state('');
let openFor: string | null = null;
const optionEls = new Map<string, HTMLButtonElement>();

const OWN_KEY = '__own__';

export function open(hevyName: string, opener?: HTMLElement | null): void {
	openFor = hevyName;
	searching = false;
	query = '';
	sheetRef?.open(opener);
}

$effect(() => {
	const dialog = hostEl?.querySelector('dialog');
	if (!dialog) return;
	const handleClose = () => {
		if (openFor === null) return;
		const name = openFor;
		openFor = null;
		searching = false;
		query = '';
		onClosed(name);
	};
	dialog.addEventListener('close', handleClose);
	return () => dialog.removeEventListener('close', handleClose);
});

function trackOption(key: string) {
	return (node: HTMLButtonElement) => {
		optionEls.set(key, node);
		return () => {
			if (optionEls.get(key) === node) optionEls.delete(key);
		};
	};
}

const sameKind = $derived(row ? exercises.filter((item) => item.kind === row.kind) : []);
const search = $derived(createSearch(sameKind, language));
const allResults = $derived(searching ? search({ query, muscle: null, equipment: null }) : []);
const visibleResults = $derived(
	allResults.slice(0, MAX_RESULTS).map((item) => ({ item, meta: resultMeta(item) })),
);

const suggestionPressed = $derived(!!row?.suggestion && row.exercise?.id === row.suggestion.id);

const showPickedSeparately = $derived(
	row?.exercise !== null && row?.exercise !== undefined && row.exercise.id !== row.suggestion?.id,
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
	<Sheet bind:this={sheetRef} title={row?.name ?? ''}>
		{#if row}
			<div
				data-searching={searching ? '' : undefined}
				class={['flex flex-col gap-4', searching && 'min-h-0 flex-1']}
			>
				<p class="-mt-2 text-sm text-ink-2">{messages.sheet.setsInHevy(row.sets)}</p>

				{#if searching}
					<div class="relative shrink-0">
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

					<div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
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
						{#if row.suggestion}
							<button
								type="button"
								{@attach trackOption(row.suggestion.id)}
								aria-pressed={suggestionPressed}
								onclick={() => row.suggestion && pickOption(row.suggestion.id)}
								class={[
									'option pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-control border px-4 py-3 text-start',
									suggestionPressed
										? 'border-accent bg-accent-soft text-ink'
										: 'border-line bg-surface text-ink',
								]}
							>
								<span class="min-w-0 flex-1">
									<span class="block wrap-anywhere text-base leading-[1.15] font-[560]">
										{row.suggestion[language]}
									</span>
									{#if row.suggestion.custom}
										<span class="mt-0.5 block text-[13px] leading-4 text-ink-2">
											{messages.yourOwn}
										</span>
									{/if}
								</span>
								{#if suggestionPressed}
									<Icon name="check" class="size-5 shrink-0 text-accent" />
								{/if}
							</button>
						{/if}

						{#if showPickedSeparately && row.exercise}
							<button
								type="button"
								{@attach trackOption(row.exercise.id)}
								aria-pressed={true}
								onclick={() => row.exercise && pickOption(row.exercise.id)}
								class="option pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-control border border-accent bg-accent-soft px-4 py-3 text-start text-ink"
							>
								<span class="min-w-0 flex-1">
									<span class="block wrap-anywhere text-base leading-[1.15] font-[560]">
										{row.exercise[language]}
									</span>
									{#if row.exercise.custom}
										<span class="mt-0.5 block text-[13px] leading-4 text-ink-2">
											{messages.yourOwn}
										</span>
									{/if}
								</span>
								<Icon name="check" class="size-5 shrink-0 text-accent" />
							</button>
						{/if}

						<button
							type="button"
							{@attach trackOption(OWN_KEY)}
							aria-pressed={row.exercise === null}
							onclick={() => pickOption(null)}
							class={[
								'option pressable flex min-h-14 w-full items-center justify-between gap-3 rounded-control border px-4 py-3 text-start',
								row.exercise === null
									? 'border-accent bg-accent-soft text-ink'
									: 'border-line bg-surface text-ink',
							]}
						>
							<span class="min-w-0 flex-1">
								<span class="block wrap-anywhere text-base leading-[1.15] font-[560]">
									{messages.sheet.keepOwn}
								</span>
								<span class="mt-0.5 block text-[13px] leading-4 text-ink-2">
									{messages.sheet.keepOwnHint}
								</span>
							</span>
							{#if row.exercise === null}
								<Icon name="check" class="size-5 shrink-0 text-accent" />
							{/if}
						</button>
					</div>

					<Button variant="quiet" onclick={() => void startSearch()} class="w-full">
						{messages.sheet.searchLibrary}
					</Button>
				{/if}

				<Button variant="primary" onclick={() => sheetRef?.close()} class="w-full shrink-0">
					{messages.sheet.done}
				</Button>
			</div>
		{/if}
	</Sheet>
</div>

<style>
:global(.sheet:has([data-searching])) {
	display: flex;
	height: 85dvh;
	flex-direction: column;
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
