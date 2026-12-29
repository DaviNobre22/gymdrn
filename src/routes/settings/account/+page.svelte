<script lang="ts">
import { tick } from 'svelte';
import { type AccountMessages, loadAccountMessages } from '#lib/i18n/account.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import {
	formatLastSeen,
	isIosBrowserTab,
	phoneName,
	syncStatusSentence,
} from '#lib/sync/format.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import '#lib/ui/exercise-row.css';
import type { PageProps } from './$types';

const SYNC_SHOW_DELAY_MS = 400;

let { data }: PageProps = $props();

const uid = $props.id();
const codeId = `${uid}-code`;
const errorId = `${uid}-error`;
const hintId = `${uid}-hint`;

let account = $state.raw<AccountMessages | null>(null);
let messagesFailed = $state(false);
let messagesSeq = 0;

let code = $state('');
let signingIn = $state(false);
let signInError = $state<string | null>(null);
let signingOut = $state(false);
let signOutFailed = $state(false);
let showSyncing = $state(false);

let codeEl = $state<HTMLInputElement | undefined>(undefined);
let nameEl = $state<HTMLHeadingElement | undefined>(undefined);
let signOutSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);

const iosBrowser = isIosBrowserTab();

function loadMessages(): void {
	const seq = ++messagesSeq;
	loadAccountMessages(i18n.language)
		.then((loaded) => {
			if (seq !== messagesSeq) return;
			account = loaded;
			messagesFailed = false;
		})
		.catch(() => {
			if (seq !== messagesSeq) return;
			account = null;
			messagesFailed = true;
		});
}

function retryLoad(): void {
	if (!account) loadMessages();
	void sync.start();
}

$effect(() => {
	const lang = i18n.language;
	if (data.account && account === null && !messagesFailed) {
		account = data.account;
		return;
	}
	void lang;
	loadMessages();
});

$effect(() => {
	void sync.start();
});

$effect(() => {
	if (sync.phase !== 'syncing') {
		showSyncing = false;
		return;
	}
	const timer = setTimeout(() => {
		showSyncing = true;
	}, SYNC_SHOW_DELAY_MS);
	return () => clearTimeout(timer);
});

const status = $derived(sync.status);
const sentence = $derived(
	account && status ? syncStatusSentence(account, status, sync.phase, showSyncing) : null,
);

function mapSignInError(a: AccountMessages, result: string): string {
	if (result === 'code') return a.errors.code;
	if (result === 'too-many') return a.errors.tooMany;
	if (result === 'offline') return a.errors.offline;
	if (result === 'other-account') return a.errors.otherAccount;
	return a.errors.failed;
}

async function handleSignIn(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (signingIn || !account) return;
	signingIn = true;
	signInError = null;
	const result = await sync.signIn(code, phoneName());
	signingIn = false;

	if (result === 'ok') {
		code = '';
		await tick();
		nameEl?.focus({ preventScroll: true });
		return;
	}
	signInError = mapSignInError(account, result);
	codeEl?.focus();
}

async function handleSignOut(): Promise<void> {
	if (signingOut) return;
	signingOut = true;
	signOutFailed = false;
	try {
		await sync.signOut();
	} catch {
		signOutFailed = true;
		return;
	} finally {
		signingOut = false;
	}
	signOutSheet?.close();
	await tick();
	codeEl?.focus({ preventScroll: true });
}
</script>

{#if !account && messagesFailed}
	<Screen
		title={i18n.messages.shell.failed.title}
		back={{ href: '/settings', label: i18n.messages.shell.tabs.settings }}
	>
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{i18n.messages.shell.failed.text}</p>
			<Button variant="quiet" onclick={retryLoad}>{i18n.messages.shell.failed.retry}</Button>
		</div>
	</Screen>
{:else if account}
	<Screen title={account.title} back={{ href: '/settings', label: account.settingsBack }}>
		{#if status === null && sync.loadError}
			<div class="flex flex-col items-start gap-4">
				<p role="alert" class="text-base text-danger">{i18n.messages.shell.failed.text}</p>
				<Button variant="quiet" onclick={retryLoad}>{account.retry}</Button>
			</div>
		{:else if status === null}
			<Skeleton class="flex flex-col gap-6">
				<div class="flex flex-col gap-2 rounded-card bg-surface p-4">
					<div class="h-5 w-1/3 rounded-chip bg-fill"></div>
					<div class="h-4 w-4/5 rounded-chip bg-fill"></div>
					<div class="h-4 w-1/2 rounded-chip bg-fill"></div>
				</div>
				<div class="h-12 w-full rounded-control bg-fill"></div>
			</Skeleton>
		{:else if status.account && sentence}
			<div class="flex flex-col gap-6">
				<section data-testid="sync-status" class="flex flex-col gap-2 rounded-card bg-surface p-4">
					<h2
						bind:this={nameEl}
						tabindex="-1"
						class="text-lg font-bold tracking-tight text-ink focus:outline-none"
					>
						{status.account.name}
					</h2>
					<p role="status" class={['text-base', sentence.isError ? 'text-danger' : 'text-ink-2']}>
						{sentence.text}
					</p>
					{#if sentence.separateRefused}
						<p role="alert" class="text-sm text-danger">
							{account.syncStatus.refused(status.refused)}
						</p>
					{/if}
					{#if status.lastSyncedAt !== null}
						<p class="text-sm text-ink-2">
							{account.lastSynced(formatLastSeen(status.lastSyncedAt, i18n.language))}
						</p>
					{/if}
				</section>

				<Button
					variant="quiet"
					disabled={sync.phase === 'syncing'}
					onclick={() => void sync.now()}
					class="w-full"
				>
					{account.backUpNow}
				</Button>

				{#if status.account.isOwner}
					<a
						href="/settings/people"
						class="exercise-row pressable opens min-h-14 rounded-card bg-surface py-3"
					>
						<span
							class="row-span-2 self-center truncate text-base leading-[1.15] font-[560] text-ink"
						>
							{account.peopleLink}
						</span>
					</a>
				{/if}

				<Button
					variant="plain"
					onclick={(event) => {
						signOutFailed = false;
						signOutSheet?.open(event.currentTarget as HTMLElement);
					}}
					class="w-full"
				>
					{account.signOut}
				</Button>
			</div>

			<Sheet bind:this={signOutSheet} title={account.signOutSheet.title} locked={signingOut}>
				<div class="flex flex-col gap-4">
					<p class="-mt-2 text-base text-ink-2">{account.signOutSheet.text}</p>
					{#if status.account.isOwner}
						<p class="text-base text-ink-2">{account.signOutSheet.owner}</p>
					{/if}
					{#if status.waiting > 0}
						<p class="text-sm font-medium text-ink">
							{account.signOutSheet.waiting(status.waiting)}
						</p>
					{/if}
					{#if signOutFailed}
						<p role="alert" class="text-sm text-danger">{account.actionErrors.failed}</p>
					{/if}
					<div class="flex flex-col gap-2">
						<Button
							variant="primary"
							disabled={signingOut}
							onclick={() => void handleSignOut()}
							class="w-full"
						>
							{account.signOutSheet.confirm}
						</Button>
						<Button
							variant="quiet"
							disabled={signingOut}
							onclick={() => signOutSheet?.dismiss()}
							class="w-full"
						>
							{account.signOutSheet.cancel}
						</Button>
					</div>
				</div>
			</Sheet>
		{:else}
			<div class="flex flex-col gap-6">
				{#if status.ended}
					<p class="rounded-card bg-surface p-4 text-base text-ink">{account.endedNotice}</p>
				{/if}

				{#if iosBrowser}
					<p class="rounded-card bg-surface p-4 text-base text-ink">{account.iosNote}</p>
				{/if}

				<p class="text-base text-ink-2">
					{status.wasSignedIn ? account.signedOutIntro : account.intro}
				</p>

				<form class="flex flex-col gap-4" onsubmit={handleSignIn} novalidate>
					<div class="flex flex-col gap-2">
						<label for={codeId} class="text-sm font-semibold text-ink">{account.codeLabel}</label>
						<input
							bind:this={codeEl}
							id={codeId}
							type="text"
							autocapitalize="characters"
							autocomplete="off"
							spellcheck="false"
							bind:value={code}
							readonly={signingIn}
							oninput={() => (signInError = null)}
							aria-invalid={signInError ? 'true' : undefined}
							aria-describedby={signInError ? `${errorId} ${hintId}` : hintId}
							class="field"
						>
						{#if signInError}
							<p id={errorId} role="alert" class="text-sm text-danger">{signInError}</p>
						{/if}
						<p id={hintId} class="text-sm text-ink-2">{account.codeHint}</p>
					</div>

					<Button type="submit" disabled={signingIn} class="w-full">
						{signingIn ? account.signingIn : account.signIn}
					</Button>
				</form>
			</div>
		{/if}
	</Screen>
{/if}
