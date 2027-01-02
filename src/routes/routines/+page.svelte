<script lang="ts">
import { onMount, tick } from 'svelte';
import { database } from '#lib/db/index.ts';
import type { Routine } from '#lib/db/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import AgentNote from '#lib/routines/AgentNote.svelte';
import { agentOf } from '#lib/routines/agent-undo.ts';
import { moveRoutine, RoutineEditor } from '#lib/routines/editor.svelte.ts';
import { setCount } from '#lib/routines/routines.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { messageTimer } from '#lib/ui/message.ts';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import Toast from '#lib/ui/Toast.svelte';

const w = $derived(i18n.messages.workout);
const h = $derived(i18n.messages.history);
const r = $derived(i18n.messages.routines);

let loadState = $state<'loading' | 'failed' | 'ready'>('loading');
let routines = $state.raw<Routine[]>([]);
let pageError = $state.raw<{ kind: 'failed' } | null>(null);
let undone = $state.raw<{ text: string } | null>(null);
let listEl = $state<HTMLElement | undefined>(undefined);
let undoneVisible = $state(false);
let undoing = false;
let loadRequest = 0;

const undoneTimer = messageTimer(() => {
	undoneVisible = false;
});

async function loadList(): Promise<void> {
	const request = ++loadRequest;
	loadState = 'loading';
	pageError = null;
	try {
		const db = await database();
		const list = await db.list('routines');
		if (request !== loadRequest) return;
		routines = list;
		loadState = 'ready';
	} catch {
		if (request !== loadRequest) return;
		routines = [];
		loadState = 'failed';
	}
}

/** After a sync. What is on screen stays until the new list is read. */
async function refreshList(): Promise<void> {
	if (loadState !== 'ready') return loadList();
	const request = ++loadRequest;
	try {
		const list = await (await database()).list('routines');
		if (request === loadRequest) routines = list;
	} catch {
		// The old list is still good.
	}
}

async function handleMove(event: MouseEvent, id: string, by: -1 | 1): Promise<void> {
	const pressed = event.currentTarget;
	try {
		// Quick taps wait for each other, and one past the end changes nothing.
		routines = await moveRoutine(id, by);
		// A list read before the move is old now.
		loadRequest++;
		pageError = null;
	} catch {
		pageError = { kind: 'failed' };
		return;
	}
	await tick();
	// The row that goes down is taken out and put back, which drops the focus.
	if (document.activeElement === document.body && pressed instanceof HTMLElement) pressed.focus();
}

async function handleUndoAgent(id: string): Promise<void> {
	if (undoing) return;
	undoing = true;
	const editor = new RoutineEditor(id);
	await editor.load();
	// With nothing of the agent's left, another phone did it first, and the list will say so.
	const result = editor.routine && agentOf(editor.routine) ? await editor.undoAgent() : 'changed';
	undoing = false;
	if (result === 'failed' || editor.status === 'failed') {
		undoneVisible = false;
		pageError = { kind: 'failed' };
		return;
	}
	pageError = null;
	await refreshList();
	if (result !== 'saved') return;
	undone = { text: editor.status === 'deleted' ? r.deleted : r.agentUndone };
	undoneVisible = true;
	undoneTimer.start();
	await tick();
	// The button pressed is gone.
	const next = listEl?.querySelector<HTMLElement>(`[href="/routines/${encodeURIComponent(id)}"]`);
	(next ?? document.querySelector<HTMLElement>('main h1'))?.focus({ preventScroll: true });
}

function factsLine(item: Routine): string {
	return `${h.exercises(item.exercises.length)} · ${r.sets(setCount(item.exercises))}`;
}

onMount(() => {
	void loadList();
	addEventListener('gymdrn:received', refreshList);
	return () => {
		removeEventListener('gymdrn:received', refreshList);
		loadRequest++;
		undoneTimer.stop();
	};
});
</script>

<Screen title={r.title} back={{ href: '/workout', label: w.back }}>
	{#if loadState === 'loading'}
		<Skeleton class="overflow-hidden rounded-card bg-surface">
			{#each Array.from({ length: 3 }).keys() as index (index)}
				<div class="flex h-16 flex-col justify-center gap-2 px-4">
					<div class="h-4 w-2/5 rounded-chip bg-fill"></div>
					<div class="h-3 w-1/3 rounded-chip bg-fill"></div>
				</div>
			{/each}
		</Skeleton>
	{:else if loadState === 'failed'}
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{r.listFailed}</p>
			<Button variant="quiet" onclick={loadList}>
				{i18n.messages.shell.failed.retry}
			</Button>
		</div>
	{:else if routines.length === 0}
		<div class="flex flex-col items-start gap-4">
			<p class="text-base text-ink-2">{r.listEmpty}</p>
			<Button href="/routines/new">{r.newRoutine}</Button>
		</div>
	{:else}
		<div class="flex flex-col gap-4">
			<ul bind:this={listEl} class="overflow-hidden rounded-card bg-surface">
				{#each routines as item, index (item.id)}
					<li class={['routine-row px-4 py-3', index > 0 && 'divided']}>
						<div class="flex min-w-0 items-center gap-2">
							<a
								href={`/routines/${encodeURIComponent(item.id)}`}
								class="pressable flex min-h-12 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-control underline-offset-4 hover:underline"
							>
								<span
									class="inline-flex min-w-0 items-center gap-1 text-base leading-snug font-[560] text-ink"
								>
									<span class="min-w-0 wrap-anywhere">{item.name}</span>
									<Icon name="back" class="size-4 shrink-0 rotate-180 text-ink-2" />
								</span>
								<span class="text-[13px] leading-4 text-ink-2">{factsLine(item)}</span>
							</a>
							<Button
								variant="quiet"
								icon
								aria-label={r.moveUp(item.name)}
								aria-disabled={index === 0 || undefined}
								onclick={(event) => handleMove(event, item.id, -1)}
							>
								<Icon name="arrow-up" />
							</Button>
							<Button
								variant="quiet"
								icon
								aria-label={r.moveDown(item.name)}
								aria-disabled={index === routines.length - 1 || undefined}
								onclick={(event) => handleMove(event, item.id, 1)}
							>
								<Icon name="arrow-down" />
							</Button>
						</div>
						{#if item.agent && agentOf(item)}
							<AgentNote
								agent={item.agent}
								name={item.name}
								onUndo={() => handleUndoAgent(item.id)}
								class="pt-2"
							/>
						{/if}
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	<Toast
		open={undoneVisible && !pageError}
		text={undone?.text ?? ''}
		kind={undone?.text === r.deleted ? 'trash' : 'check'}
		of={undone}
	/>
	<Toast open={!!pageError} text={h.failed} kind="warning" of={pageError}>
		{#snippet action()}
			<Button variant="quiet" class="dismiss" onclick={() => (pageError = null)}
				>{w.dismiss}</Button
			>
		{/snippet}
	</Toast>
</Screen>

<style>
.routine-row {
	position: relative;
}

.routine-row.divided::before {
	position: absolute;
	inset: 0 0 auto 1rem;
	height: 1px;
	background-color: var(--color-line);
	content: "";
}
</style>
