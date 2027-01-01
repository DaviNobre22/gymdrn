<script lang="ts">
import { onDestroy, tick, untrack } from 'svelte';
import { database } from '#lib/db/index.ts';
import { loadExercises } from '#lib/exercises/library.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { type ImportMessages, loadImportMessages } from '#lib/i18n/import.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { HevyError, type HevyFile, parseHevy } from '#lib/import/hevy.ts';
import MatchSheet from '#lib/import/MatchSheet.svelte';
import ReviewView, { type GroupKey } from '#lib/import/ReviewView.svelte';
import { type FoundExercise, type ReviewRow, reviewRows, toMatches } from '#lib/import/review.ts';
import { checkImport, saveImport } from '#lib/import/save.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import type { PageProps } from './$types';

const MAX_FILE_BYTES = 20_000_000;
const SAVING_SHOW_DELAY_MS = 150;

type View = 'start' | 'reading' | 'error' | 'review' | 'done' | 'nothing-new';
type ErrorKind = 'not-hevy' | 'empty' | 'date' | 'broken' | 'open-failed';

let { data }: PageProps = $props();

const uid = $props.id();
const howToId = `${uid}-howto`;

let messages = $state.raw<ImportMessages | null>(untrack(() => data.messages));
let messagesFailed = $state(false);
let messagesSeq = 0;
let skipInitialLoad = untrack(() => data.messages !== null);

let view = $state<View>('start');
let errorKind = $state<ErrorKind>('open-failed');

let parsedFile = $state.raw<HevyFile | null>(null);
let checkedWorkouts = $state(0);
let checkedSets = $state(0);
let checkedFrom = $state<number | null>(null);
let checkedTo = $state<number | null>(null);
let foundExercises = $state.raw<FoundExercise[]>([]);
let remembered = $state.raw<Map<string, string>>(new Map());
let exercises = $state.raw<Exercise[]>([]);
let picks = $state.raw<Map<string, string | null>>(new Map());
let expanded = $state<Record<GroupKey, boolean>>({
	own: false,
	matched: false,
	alreadyOwn: false,
});

let saving = $state(false);
let showImporting = $state(false);
let saveFailed = $state(false);
let savedWorkouts = $state(0);

let activeRowName = $state<string | null>(null);
let fileInput = $state<HTMLInputElement | undefined>(undefined);
let chooseAnotherBtn = $state<HTMLElement | undefined>(undefined);
let reviewRef = $state<ReturnType<typeof ReviewView> | undefined>(undefined);
let matchSheetRef = $state<ReturnType<typeof MatchSheet> | undefined>(undefined);

let fileSeq = 0;
let recheckSeq = 0;
let destroyed = false;
let dataReceived = sync.received;
let failedReceived: number | null = null;
let prevView: View = 'start';

onDestroy(() => {
	destroyed = true;
});

function loadMessages(): void {
	const seq = ++messagesSeq;
	loadImportMessages(i18n.language)
		.then((loaded) => {
			if (destroyed || seq !== messagesSeq) return;
			messages = loaded;
			messagesFailed = false;
		})
		.catch(() => {
			if (destroyed || seq !== messagesSeq) return;
			messages = null;
			messagesFailed = true;
		});
}

$effect(() => {
	void i18n.language;
	if (skipInitialLoad) {
		skipInitialLoad = false;
		return;
	}
	loadMessages();
});

$effect(() => {
	void sync.start();
	void sync.now();
});

$effect(() => {
	if (!saving) {
		showImporting = false;
		return;
	}
	const timer = setTimeout(() => {
		showImporting = true;
	}, SAVING_SHOW_DELAY_MS);
	return () => clearTimeout(timer);
});

// Sync arriving during review refreshes what is already saved without losing the person's picks.
$effect(() => {
	const nextReceived = sync.received;
	const currentView = view;
	const currentFile = parsedFile;
	const isSaving = saving;
	if (currentView !== 'review' || !currentFile || isSaving) return;
	if (nextReceived === dataReceived || nextReceived === failedReceived) return;

	const currentFileSeq = fileSeq;
	const seq = ++recheckSeq;
	database()
		.then((db) => {
			if (destroyed || seq !== recheckSeq || currentFileSeq !== fileSeq) return null;
			return Promise.all([loadExercises(), checkImport(db, currentFile)]);
		})
		.then((result) => {
			if (
				!result ||
				destroyed ||
				seq !== recheckSeq ||
				currentFileSeq !== fileSeq ||
				view !== 'review' ||
				saving
			)
				return;
			const [loadedExercises, checked] = result;
			exercises = loadedExercises;
			checkedWorkouts = checked.workouts;
			checkedSets = checked.sets;
			checkedFrom = checked.from;
			checkedTo = checked.to;
			foundExercises = checked.exercises;
			remembered = checked.matches;
			dataReceived = nextReceived;
			failedReceived = null;
			if (checked.workouts === 0) {
				matchSheetRef?.close();
				view = 'nothing-new';
			} else if (
				activeRowName !== null &&
				!checked.exercises.some((item) => item.name === activeRowName)
			) {
				matchSheetRef?.close();
			}
		})
		.catch(() => {
			if (destroyed || seq !== recheckSeq || currentFileSeq !== fileSeq || saving) return;
			failedReceived = nextReceived;
		});
});

function focusHeading(): void {
	const heading = document.querySelector<HTMLHeadingElement>('main.screen h1');
	if (heading) {
		heading.tabIndex = -1;
		heading.focus({ preventScroll: true });
	}
}

$effect(() => {
	const current = view;
	if (current === prevView) return;
	prevView = current;

	void (async () => {
		await tick();
		if (destroyed) return;
		window.scrollTo({ top: 0, behavior: 'instant' });
		if (current === 'error') {
			chooseAnotherBtn?.focus({ preventScroll: true });
			return;
		}
		focusHeading();
	})();
});

const rows = $derived(reviewRows(foundExercises, remembered, picks, exercises));
const activeRow = $derived(
	activeRowName === null ? null : (rows.find((row) => row.name === activeRowName) ?? null),
);

function groupOf(row: ReviewRow): GroupKey {
	if (row.exercise === null) return 'own';
	return row.exercise.custom ? 'alreadyOwn' : 'matched';
}

const pageTitle = $derived.by(() => {
	if (!messages) return i18n.messages.shell.failed.title;
	if (view === 'review') return messages.reviewTitle;
	if (view === 'done') return messages.doneTitle(savedWorkouts);
	if (view === 'nothing-new') return messages.nothingNewTitle;
	return messages.title;
});

function errorText(m: ImportMessages, kind: ErrorKind): string {
	if (kind === 'not-hevy') return m.errors.notHevy;
	if (kind === 'empty') return m.errors.empty;
	if (kind === 'date') return m.errors.date;
	if (kind === 'broken') return m.errors.broken;
	return m.errors.openFailed;
}

function openPicker(): void {
	fileInput?.click();
}

function showFileError(kind: typeof errorKind): void {
	parsedFile = null;
	errorKind = kind;
	view = 'error';
}

async function handleFileChange(event: Event): Promise<void> {
	const input = event.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	input.value = '';
	if (!file) return;

	const seq = ++fileSeq;
	recheckSeq++;
	saving = false;
	saveFailed = false;
	activeRowName = null;

	if (file.size > MAX_FILE_BYTES) {
		showFileError('not-hevy');
		return;
	}

	view = 'reading';

	try {
		const text = await file.text();
		if (destroyed || seq !== fileSeq) return;

		const parsed = parseHevy(text);
		const readAt = sync.received;
		const db = await database();
		if (destroyed || seq !== fileSeq) return;

		const [loadedExercises, checked] = await Promise.all([
			loadExercises(),
			checkImport(db, parsed),
		]);
		if (destroyed || seq !== fileSeq) return;

		parsedFile = parsed;
		checkedWorkouts = checked.workouts;
		checkedSets = checked.sets;
		checkedFrom = checked.from;
		checkedTo = checked.to;
		foundExercises = checked.exercises;
		remembered = checked.matches;
		exercises = loadedExercises;
		dataReceived = readAt;
		failedReceived = null;
		picks = new Map();
		expanded = { own: false, matched: false, alreadyOwn: false };

		view = checked.workouts === 0 ? 'nothing-new' : 'review';
	} catch (error) {
		if (destroyed || seq !== fileSeq) return;
		showFileError(error instanceof HevyError ? error.reason : 'open-failed');
	}
}

function handleOpenRow(row: ReviewRow, opener: HTMLButtonElement): void {
	if (saving) return;
	activeRowName = row.name;
	matchSheetRef?.open(row.name, opener);
}

function handlePick(hevyName: string, exerciseId: string | null): void {
	if (!rows.some((row) => row.name === hevyName)) return;

	const next = new Map(picks);
	next.set(hevyName, exerciseId);
	picks = next;

	const after = reviewRows(foundExercises, remembered, next, exercises).find(
		(row) => row.name === hevyName,
	);
	const afterGroup = after ? groupOf(after) : null;
	if (afterGroup && !expanded[afterGroup]) {
		expanded = { ...expanded, [afterGroup]: true };
	}
}

async function handleSheetClosed(hevyName: string): Promise<void> {
	await tick();
	if (destroyed || view !== 'review') return;
	if (!reviewRef?.focusRow(hevyName)) {
		focusHeading();
	}
}

async function handleImport(): Promise<void> {
	if (saving || !parsedFile) return;
	const currentFile = parsedFile;
	const currentFileSeq = fileSeq;
	saving = true;
	saveFailed = false;

	try {
		const db = await database();
		const result = await saveImport(db, currentFile, toMatches(rows));
		if (destroyed || currentFileSeq !== fileSeq) return;
		savedWorkouts = result.workouts;
		view = result.workouts === 0 ? 'nothing-new' : 'done';
	} catch {
		if (destroyed || currentFileSeq !== fileSeq) return;
		saveFailed = true;
		// A refresh that failed gets another try too.
		failedReceived = null;
	} finally {
		if (!destroyed && currentFileSeq === fileSeq) saving = false;
	}
}
</script>

<input bind:this={fileInput} type="file" hidden onchange={(event) => void handleFileChange(event)}>

{#snippet howTo(m: ImportMessages)}
	<section aria-labelledby={howToId} class="flex flex-col gap-3 rounded-card bg-surface p-4">
		<h2 id={howToId} class="text-lg font-bold tracking-tight text-ink">
			{m.howToTitle}
		</h2>
		<ol class="steps flex list-decimal flex-col gap-2 text-base text-ink">
			{#each m.steps as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
	</section>
{/snippet}

{#if !messages && messagesFailed}
	<Screen
		title={i18n.messages.shell.failed.title}
		back={{ href: '/settings', label: i18n.messages.shell.tabs.settings }}
	>
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{i18n.messages.shell.failed.text}</p>
			<Button variant="quiet" onclick={loadMessages}>{i18n.messages.shell.failed.retry}</Button>
		</div>
	</Screen>
{:else if messages}
	<Screen title={pageTitle} back={{ href: '/settings', label: messages.settingsBack }}>
		{#if view === 'start'}
			<div class="flex flex-col gap-6">
				<p class="text-base text-ink-2">{messages.intro}</p>

				{@render howTo(messages)}

				<div class="flex flex-col gap-3">
					<Button variant="primary" onclick={openPicker} class="w-full">
						{messages.chooseFile}
					</Button>
					<p class="text-sm text-ink-2">{messages.reassurance}</p>
				</div>
			</div>
		{:else if view === 'reading'}
			<Skeleton class="flex flex-col gap-6">
				<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
					<div class="summary-grid grid gap-2">
						{#each Array.from({ length: 3 }).keys() as index (index)}
							<div class="flex flex-col gap-2">
								<div class="skeleton-count w-12 rounded-chip bg-fill"></div>
								<div class="skeleton-label h-4 rounded-chip bg-fill"></div>
							</div>
						{/each}
					</div>
					<div class="h-4 w-2/3 rounded-chip bg-fill"></div>
				</div>
				<div class="flex flex-col gap-2">
					<div class="h-5 w-1/2 rounded-chip bg-fill"></div>
					<div class="overflow-hidden rounded-card bg-surface">
						{#each Array.from({ length: 4 }).keys() as index (index)}
							<div class="flex h-16 flex-col justify-center gap-2 px-4">
								<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
								<div class="h-3 w-1/3 rounded-chip bg-fill"></div>
							</div>
						{/each}
					</div>
				</div>
			</Skeleton>
		{:else if view === 'error'}
			<div class="flex flex-col gap-6">
				<p role="alert" class="rounded-card bg-surface p-4 text-base text-danger">
					{errorText(messages, errorKind)}
				</p>
				<Button
					variant="primary"
					bind:element={chooseAnotherBtn}
					onclick={openPicker}
					class="w-full"
				>
					{messages.chooseAnother}
				</Button>
				{@render howTo(messages)}
			</div>
		{:else if view === 'review' && parsedFile}
			<ReviewView
				bind:this={reviewRef}
				{messages}
				language={i18n.language}
				file={parsedFile}
				workouts={checkedWorkouts}
				sets={checkedSets}
				from={checkedFrom}
				to={checkedTo}
				{rows}
				{expanded}
				{saving}
				{showImporting}
				{saveFailed}
				onOpenRow={handleOpenRow}
				onExpand={(key) => {
					expanded = { ...expanded, [key]: true };
				}}
				onImport={() => void handleImport()}
			/>
		{:else if view === 'done'}
			<div class="flex flex-col gap-6">
				<div class="flex flex-col gap-2">
					<div class="flex items-center gap-3">
						<span class="done-tick inline-flex shrink-0 items-center justify-center rounded-full">
							<Icon name="check" class="size-6" />
						</span>
						<p class="text-base text-ink">{messages.savedOnPhone}</p>
					</div>
					{#if sync.status?.account}
						<p class="text-sm text-ink-2">{messages.backupCatchesUp}</p>
					{/if}
				</div>
				<Button variant="primary" href="/history" class="w-full">
					{messages.seeHistory}
				</Button>
			</div>
		{:else if view === 'nothing-new' && parsedFile}
			<div class="flex flex-col gap-6">
				<p class="rounded-card bg-surface p-4 text-base text-ink">
					{messages.allAlreadyIn(parsedFile.workouts.length)}
				</p>
				<Button variant="primary" onclick={openPicker} class="w-full">
					{messages.chooseAnother}
				</Button>
			</div>
		{/if}
	</Screen>

	<MatchSheet
		bind:this={matchSheetRef}
		{messages}
		language={i18n.language}
		{exercises}
		row={activeRow}
		onPick={handlePick}
		onClosed={(name) => void handleSheetClosed(name)}
	/>
{/if}

<style>
:global(main.screen h1[tabindex="-1"]:focus) {
	outline: none;
}

.steps {
	list-style-position: inside;
}

.summary-grid {
	grid-template-columns: repeat(3, minmax(0, 1fr));
}

.skeleton-count {
	height: 1.75rem;
}

.skeleton-label {
	width: 4rem;
}

.done-tick {
	width: 2.5rem;
	height: 2.5rem;
	background-color: var(--color-accent-soft);
	color: var(--color-accent);
}
</style>
