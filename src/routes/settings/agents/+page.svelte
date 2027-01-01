<script lang="ts">
import { tick } from 'svelte';
import { type AgentsMessages, loadAgentsMessages } from '#lib/i18n/agents.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import {
	dayText,
	arrived as didArrive,
	endAgent,
	listAgents,
	takeHandedRequest,
} from '#lib/sync/agents.ts';
import type { AgentRequest, ConnectedAgent } from '#lib/sync/protocol.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import '#lib/ui/exercise-row.css';
import type { PageProps } from './$types';

const POLL_MS = 2_000;
const WAIT_MS = 2 * 60 * 1_000;

let { data }: PageProps = $props();

const handed = takeHandedRequest();

let text = $state.raw<AgentsMessages | null>(null);
let messagesFailed = $state(false);
let messagesSeq = 0;

let agents = $state.raw<ConnectedAgent[]>([]);
let viewState = $state<'loading' | 'ready' | 'signed-out' | 'offline' | 'failed'>('loading');
let loadSeq = 0;

let waitingRequest = $state.raw<AgentRequest | null>(handed);
const waitingApp = handed?.app ?? '';
let waitingKind = $state<'waiting' | 'arrived' | 'unfinished' | null>(handed ? 'waiting' : null);
const waitStartedAt = handed ? Date.now() : 0;
let waitTimer: ReturnType<typeof setTimeout> | undefined;
let checking = false;
/** Goes up when an agent is disconnected: a list asked for before that is old. */
let ended = 0;
let destroyed = false;

let connectEl = $state<HTMLElement | undefined>(undefined);
let endSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let endTarget = $state.raw<ConnectedAgent | null>(null);
let endBusy = $state(false);
let endError = $state<string | null>(null);

const statusText = $derived.by(() => {
	if (!text || !waitingKind) return '';
	if (waitingKind === 'waiting') return text.waiting(waitingApp);
	if (waitingKind === 'arrived') return text.arrived(waitingApp);
	return text.unfinished(waitingApp);
});

function clearWaitTimer(): void {
	if (waitTimer !== undefined) {
		clearTimeout(waitTimer);
		waitTimer = undefined;
	}
}

function schedulePoll(): void {
	clearWaitTimer();
	if (destroyed || !waitingRequest || waitingKind !== 'waiting') return;
	if (document.visibilityState !== 'visible') return;
	const elapsed = Date.now() - waitStartedAt;
	if (elapsed >= WAIT_MS) {
		waitingKind = 'unfinished';
		return;
	}
	const delay = Math.min(POLL_MS, WAIT_MS - elapsed);
	waitTimer = setTimeout(() => {
		waitTimer = undefined;
		if (destroyed || !waitingRequest || waitingKind !== 'waiting') return;
		if (document.visibilityState !== 'visible') return;
		if (Date.now() - waitStartedAt >= WAIT_MS) {
			waitingKind = 'unfinished';
			return;
		}
		void checkWaiting();
	}, delay);
}

async function checkWaiting(): Promise<void> {
	if (destroyed || !waitingRequest || checking) return;
	const target = waitingRequest;
	const endedBefore = ended;
	checking = true;
	clearWaitTimer();
	const result = await listAgents(sync);
	checking = false;
	if (destroyed) return;
	if (result.ok && endedBefore === ended) {
		agents = result.data;
		viewState = 'ready';
		if (waitingRequest === target && didArrive(result.data, target)) {
			waitingKind = 'arrived';
			waitingRequest = null;
			clearWaitTimer();
			return;
		}
	} else if (!result.ok && result.error === 'session') {
		waitingRequest = null;
		waitingKind = null;
		clearWaitTimer();
		viewState = 'signed-out';
		return;
	}
	if (waitingKind === 'waiting') {
		if (Date.now() - waitStartedAt >= WAIT_MS) {
			waitingKind = 'unfinished';
		} else {
			schedulePoll();
		}
	}
}

function handleVisibilityChange(): void {
	if (destroyed || document.visibilityState !== 'visible') {
		clearWaitTimer();
		return;
	}
	if (waitingRequest && (waitingKind === 'waiting' || waitingKind === 'unfinished')) {
		void checkWaiting();
	}
}

function loadMessages(): void {
	const seq = ++messagesSeq;
	loadAgentsMessages(i18n.language)
		.then((loaded) => {
			if (seq !== messagesSeq) return;
			text = loaded;
			messagesFailed = false;
		})
		.catch(() => {
			if (seq !== messagesSeq) return;
			text = null;
			messagesFailed = true;
		});
}

function showSignedOut(): void {
	waitingRequest = null;
	waitingKind = null;
	clearWaitTimer();
	viewState = 'signed-out';
}

function showAgents(found: typeof agents): void {
	agents = found;
	viewState = 'ready';
	if (waitingRequest && didArrive(found, waitingRequest)) {
		waitingKind = 'arrived';
		waitingRequest = null;
		clearWaitTimer();
	} else if (waitingRequest && waitingKind === 'waiting') {
		schedulePoll();
	}
}

async function loadList(): Promise<void> {
	const seq = ++loadSeq;
	viewState = 'loading';
	const status = await sync.refresh();
	if (seq !== loadSeq || destroyed) return;
	if (!status) {
		viewState = 'failed';
		return;
	}
	if (!status.account) {
		showSignedOut();
		return;
	}
	const result = await listAgents(sync);
	if (seq !== loadSeq || destroyed) return;
	if (result.ok) {
		showAgents(result.data);
		return;
	}
	if (result.error === 'session') showSignedOut();
	else viewState = result.error === 'offline' ? 'offline' : 'failed';
}

function retryLoad(): void {
	if (!text) loadMessages();
	void loadList();
}

function askDisconnect(agent: ConnectedAgent, opener: HTMLElement | null): void {
	endTarget = agent;
	endError = null;
	endBusy = false;
	endSheet?.open(opener);
}

async function confirmDisconnect(): Promise<void> {
	if (!endTarget || !text || endBusy) return;
	endBusy = true;
	endError = null;
	const target = endTarget;
	const result = await endAgent(sync, target.id);
	endBusy = false;

	if (result.ok) {
		ended++;
		agents = agents.filter((item) => item.id !== target.id);
		if (waitingKind === 'arrived') waitingKind = null;
		endSheet?.close();
		await tick();
		connectEl?.focus({ preventScroll: true });
		return;
	}
	if (result.error === 'session') {
		endSheet?.close();
		waitingRequest = null;
		waitingKind = null;
		clearWaitTimer();
		viewState = 'signed-out';
		return;
	}
	endError = result.error === 'offline' ? text.errors.offline : text.errors.failed;
}

function subtitle(agent: ConnectedAgent, t: AgentsMessages): string {
	const connected = t.connected(dayText(agent.createdAt, i18n.language));
	const usage =
		agent.lastSeenAt === agent.createdAt
			? t.unused
			: t.used(dayText(agent.lastSeenAt, i18n.language));
	return `${connected} · ${usage}`;
}

$effect(() => {
	const lang = i18n.language;
	if (data.agents && text === null && !messagesFailed) {
		text = data.agents;
		return;
	}
	void lang;
	loadMessages();
});

$effect(() => {
	destroyed = false;
	document.addEventListener('visibilitychange', handleVisibilityChange);
	void loadList();
	return () => {
		destroyed = true;
		loadSeq++;
		clearWaitTimer();
		document.removeEventListener('visibilitychange', handleVisibilityChange);
	};
});
</script>

{#if !text && messagesFailed}
	<Screen
		title={i18n.messages.shell.failed.title}
		back={{ href: '/settings', label: i18n.messages.shell.tabs.settings }}
	>
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{i18n.messages.shell.failed.text}</p>
			<Button variant="quiet" onclick={retryLoad}>{i18n.messages.shell.failed.retry}</Button>
		</div>
	</Screen>
{:else if text}
	<Screen title={text.title} back={{ href: '/settings', label: text.back }}>
		{#if viewState === 'loading'}
			<Skeleton>
				<div class="flex flex-col gap-4">
					<div class="flex flex-col gap-3">
						{#each [0, 1] as index (index)}
							<div class="flex flex-col gap-2 rounded-card bg-surface p-4">
								<div class="h-5 w-1/3 rounded-chip bg-fill"></div>
								<div class="h-4 w-2/3 rounded-chip bg-fill"></div>
							</div>
						{/each}
					</div>
					<div class="h-12 w-full rounded-control bg-fill"></div>
				</div>
			</Skeleton>
		{:else if viewState === 'signed-out'}
			<div class="flex flex-col items-start gap-4">
				<p class="text-base text-ink-2">{text.signIn}</p>
				<Button variant="quiet" href="/settings/account">{text.signInLink}</Button>
			</div>
		{:else if viewState === 'offline' || viewState === 'failed'}
			<div class="flex flex-col items-start gap-4">
				<p
					role="alert"
					class={['text-base', viewState === 'offline' ? 'text-ink-2' : 'text-danger']}
				>
					{viewState === 'offline' ? text.offline : text.loadFailed}
				</p>
				<Button variant="quiet" onclick={retryLoad}>{text.retry}</Button>
			</div>
		{:else}
			<div class="flex flex-col gap-6">
				<div
					role="status"
					class={statusText
						? 'flex items-center gap-2 rounded-card bg-surface p-4 text-sm text-ink'
						: 'sr-only'}
				>
					{#if statusText && waitingKind === 'arrived'}
						<span class="shrink-0" style="color: var(--color-accent);"
							><Icon name="check" class="size-5" /></span
						>
					{/if}{statusText}
				</div>

				{#if agents.length === 0}
					<p class="text-base text-ink-2">{text.empty}</p>
				{:else}
					<ul class="flex flex-col gap-3">
						{#each agents as agent (agent.id)}
							<li>
								<button
									type="button"
									class="exercise-row pressable opens min-h-16 rounded-card bg-surface py-3!"
									onclick={(event) => askDisconnect(agent, event.currentTarget as HTMLElement)}
								>
									<span class="truncate text-base leading-[1.15] font-[560] text-ink"
										>{agent.name}</span
									>
									<span class="text-[13px] leading-4 text-ink-2">{subtitle(agent, text)}</span>
									{#if agent.canWrite === false}
										<span class="text-[13px] leading-4 text-ink-2">{text.readOnly}</span>
									{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/if}

				<Button
					bind:element={connectEl}
					variant={agents.length === 0 ? 'primary' : 'quiet'}
					href="/settings/agents/connect"
					class="w-full"
				>
					{text.connect}
				</Button>

				{#if agents.length > 0}
					<p class="text-sm text-ink-2">{text.hint}</p>
				{/if}
			</div>
		{/if}

		<Sheet
			bind:this={endSheet}
			title={endTarget ? text.disconnectSheet.title(endTarget.name) : ''}
			locked={endBusy}
		>
			{#if endTarget}
				<div class="flex flex-col gap-4">
					<p class="-mt-2 text-base text-ink-2">{text.disconnectSheet.text}</p>
					{#if endError}
						<p role="alert" class="text-sm text-danger">{endError}</p>
					{/if}
					<div class="flex flex-col gap-2">
						<Button
							variant="danger"
							disabled={endBusy}
							onclick={() => void confirmDisconnect()}
							class="w-full"
						>
							{text.disconnectSheet.confirm}
						</Button>
						<Button
							variant="quiet"
							disabled={endBusy}
							onclick={() => endSheet?.dismiss()}
							class="w-full"
						>
							{text.disconnectSheet.cancel}
						</Button>
					</div>
				</div>
			{/if}
		</Sheet>
	</Screen>
{/if}
