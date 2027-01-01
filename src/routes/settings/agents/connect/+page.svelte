<script lang="ts">
import { tick } from 'svelte';
import { type AgentsMessages, loadAgentsMessages } from '#lib/i18n/agents.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { answerRequest, handOverRequest, lookUpNumber } from '#lib/sync/agents.ts';
import type { AgentRequest } from '#lib/sync/protocol.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import { goto } from '$app/navigation';
import type { PageProps } from './$types';

const CROSS =
	'M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z';

let { data }: PageProps = $props();

const uid = $props.id();
const numberId = `${uid}-number`;
const errorId = `${uid}-error`;

let text = $state.raw<AgentsMessages | null>(null);
let messagesFailed = $state(false);
let messagesSeq = 0;

let viewState = $state<'loading' | 'ready' | 'signed-out' | 'failed'>('loading');
let loadSeq = 0;

const address = typeof location === 'undefined' ? '' : `${location.origin}/mcp`;
let copied = $state(false);
let copyFailed = $state(false);

let number = $state('');
let checking = $state(false);
let numberError = $state<string | null>(null);
let numberEl = $state<HTMLInputElement | undefined>(undefined);

let approvalSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let pending = $state.raw<AgentRequest | null>(null);
let answering = $state(false);
let sheetError = $state<string | null>(null);

function formatNumber(raw: string): string {
	const digits = raw.replace(/\D/g, '').slice(0, 6);
	return digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

function handleInput(event: Event): void {
	numberError = null;
	const input = event.currentTarget as HTMLInputElement;
	const raw = input.value;
	const caret = input.selectionStart ?? raw.length;
	const formatted = formatNumber(raw);
	const digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
	let nextCaret = 0;
	let seen = 0;
	while (nextCaret < formatted.length && seen < digitsBefore) {
		if (formatted[nextCaret] !== ' ') seen++;
		nextCaret++;
	}
	number = formatted;
	input.value = formatted;
	input.setSelectionRange(nextCaret, nextCaret);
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

async function checkAccount(): Promise<void> {
	const seq = ++loadSeq;
	viewState = 'loading';
	const status = await sync.refresh();
	if (seq !== loadSeq) return;
	if (!status) {
		viewState = 'failed';
		return;
	}
	viewState = status.account ? 'ready' : 'signed-out';
}

function retryLoad(): void {
	if (!text) loadMessages();
	void checkAccount();
}

async function handleCopy(): Promise<void> {
	copyFailed = false;
	try {
		await navigator.clipboard.writeText(address);
		copied = true;
	} catch {
		copied = false;
		copyFailed = true;
	}
}

async function handleSubmit(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (checking || !text) return;
	const digits = number.replace(/\D/g, '');
	if (digits.length < 6) {
		numberError = text.errors.short;
		numberEl?.focus();
		return;
	}
	checking = true;
	numberError = null;
	const result = await lookUpNumber(sync, digits);
	checking = false;

	if (result.ok) {
		pending = result.data;
		sheetError = null;
		approvalSheet?.open(numberEl ?? null);
		return;
	}
	if (result.error === 'session') {
		viewState = 'signed-out';
		return;
	}
	if (result.error === 'code') numberError = text.errors.code;
	else if (result.error === 'too-many') numberError = text.errors.tooMany;
	else if (result.error === 'offline') numberError = text.errors.offline;
	else numberError = text.errors.failed;
	numberEl?.focus();
}

async function handleAnswer(answer: 'approve' | 'refuse'): Promise<void> {
	if (!pending || !text || answering) return;
	answering = true;
	sheetError = null;
	const request = pending;
	const result = await answerRequest(sync, request.id, answer);
	answering = false;

	if (result.ok) {
		if (answer === 'approve') handOverRequest(request);
		approvalSheet?.close();
		await goto('/settings/agents', { replaceState: true });
		return;
	}
	if (result.error === 'session') {
		approvalSheet?.close();
		viewState = 'signed-out';
		return;
	}
	if (result.error === 'missing') {
		approvalSheet?.close();
		if (answer === 'refuse') {
			await goto('/settings/agents', { replaceState: true });
			return;
		}
		numberError = text.errors.missing;
		await tick();
		numberEl?.focus();
		return;
	}
	sheetError = result.error === 'offline' ? text.errors.offline : text.errors.failed;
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
	void checkAccount();
	return () => {
		loadSeq++;
	};
});
</script>

{#if !text && messagesFailed}
	<Screen
		title={i18n.messages.shell.failed.title}
		back={{ href: '/settings/agents', label: i18n.messages.shell.tabs.settings }}
	>
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{i18n.messages.shell.failed.text}</p>
			<Button variant="quiet" onclick={retryLoad}>{i18n.messages.shell.failed.retry}</Button>
		</div>
	</Screen>
{:else if text}
	<Screen title={text.connect} back={{ href: '/settings/agents', label: text.title }}>
		{#if viewState === 'loading'}
			<Skeleton>
				<div class="flex flex-col gap-6">
					<div class="h-4 w-4/5 rounded-chip bg-fill"></div>
					<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
						<div class="h-4 w-1/3 rounded-chip bg-fill"></div>
						<div class="h-5 w-2/3 rounded-chip bg-fill"></div>
						<div class="h-12 w-full rounded-control bg-fill"></div>
					</div>
					<div class="h-12 w-full rounded-control bg-fill"></div>
				</div>
			</Skeleton>
		{:else if viewState === 'signed-out'}
			<div class="flex flex-col items-start gap-4">
				<p class="text-base text-ink-2">{text.signIn}</p>
				<Button variant="quiet" href="/settings/account">{text.signInLink}</Button>
			</div>
		{:else if viewState === 'failed'}
			<div class="flex flex-col items-start gap-4">
				<p role="alert" class="text-base text-danger">{text.loadFailed}</p>
				<Button variant="quiet" onclick={retryLoad}>{text.retry}</Button>
			</div>
		{:else}
			<div class="flex flex-col gap-6">
				<p class="text-base text-ink-2">{text.addressIntro}</p>

				<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
					<span class="text-sm font-semibold text-ink">{text.address}</span>
					<p class="text-base text-ink select-all wrap-anywhere">{address}</p>
					{#if copyFailed}
						<p role="alert" class="text-sm text-danger">{text.copyFailed}</p>
					{/if}
					<Button variant="quiet" onclick={() => void handleCopy()} class="w-full">
						{copied ? text.copied : text.copy}
					</Button>
				</div>

				<form class="flex flex-col gap-4" onsubmit={handleSubmit} novalidate>
					<div class="flex flex-col gap-2">
						<label for={numberId} class="text-sm font-semibold text-ink">{text.number}</label>
						<input
							bind:this={numberEl}
							id={numberId}
							type="text"
							inputmode="numeric"
							autocomplete="off"
							spellcheck="false"
							value={number}
							readonly={checking}
							oninput={handleInput}
							aria-invalid={numberError ? 'true' : undefined}
							aria-describedby={numberError ? errorId : undefined}
							class="field text-center font-bold tabular-nums"
							style="font-size: 1.75rem; letter-spacing: 0.1em;"
						>
						{#if numberError}
							<p id={errorId} role="alert" class="text-sm text-danger">{numberError}</p>
						{/if}
					</div>

					<Button type="submit" disabled={checking} class="w-full">
						{checking ? text.checking : text.next}
					</Button>
				</form>

				<p class="text-sm text-ink-2">{text.warning}</p>
			</div>
		{/if}

		<Sheet
			bind:this={approvalSheet}
			title={pending ? text.approval.title(pending.app) : ''}
			locked={answering}
		>
			{#if pending}
				<div class="flex flex-col gap-4">
					<ul class="-mt-2 flex flex-col gap-3 text-base text-ink">
						<li class="flex items-start gap-3">
							<span class="shrink-0" style="color: var(--color-accent); margin-top: 0.125rem;">
								<Icon name="check" class="size-5" />
							</span>
							<span>{text.approval.routines}</span>
						</li>
						<li class="flex items-start gap-3">
							<span class="shrink-0" style="color: var(--color-accent); margin-top: 0.125rem;">
								<Icon name="check" class="size-5" />
							</span>
							<span>{text.approval.workouts}</span>
						</li>
						<li class="flex items-start gap-3">
							<span class="shrink-0" style="color: var(--color-accent); margin-top: 0.125rem;">
								<Icon name="check" class="size-5" />
							</span>
							<span>{text.approval.changes}</span>
						</li>
						<li class="flex items-start gap-3">
							<span class="shrink-0 text-ink-2" style="margin-top: 0.125rem;">
								<Icon path={CROSS} class="size-5" />
							</span>
							<span>{text.approval.never}</span>
						</li>
					</ul>
					<p class="text-sm text-ink-2">
						{text.approval.privacy(pending.app, pending.app === 'ChatGPT' ? 'OpenAI' : 'Anthropic')}
					</p>
					{#if sheetError}
						<p role="alert" class="text-sm text-danger">{sheetError}</p>
					{/if}
					<div class="flex flex-col gap-2">
						<Button
							variant="primary"
							disabled={answering}
							onclick={() => void handleAnswer('approve')}
							class="w-full"
						>
							{text.approval.approve}
						</Button>
						<Button
							variant="quiet"
							disabled={answering}
							onclick={() => void handleAnswer('refuse')}
							class="w-full"
						>
							{text.approval.refuse}
						</Button>
					</div>
				</div>
			{/if}
		</Sheet>
	</Screen>
{/if}
