<script lang="ts">
import { tick } from 'svelte';
import { type AccountMessages, loadAccountMessages } from '#lib/i18n/account.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { endAgent } from '#lib/sync/agents.ts';
import CodeSheet from '#lib/sync/CodeSheet.svelte';
import { actionErrorText, formatExpiry, formatLastSeen } from '#lib/sync/format.ts';
import InviteSheet from '#lib/sync/InviteSheet.svelte';
import { createCode, endPhone, listPeople } from '#lib/sync/people.ts';
import type { ConnectedAgent, Person, Phone } from '#lib/sync/protocol.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

let account = $state.raw<AccountMessages | null>(null);
let messagesFailed = $state(false);
let messagesSeq = 0;

let people = $state.raw<Person[]>([]);
let viewState = $state<'loading' | 'ready' | 'offline' | 'failed' | 'forbidden'>('loading');
let loadSeq = 0;

let cardErrors = $state<Record<string, string>>({});
let codeBusyId = $state<string | null>(null);

let inviteSheet = $state<ReturnType<typeof InviteSheet> | undefined>(undefined);
let codeSheet = $state<ReturnType<typeof CodeSheet> | undefined>(undefined);
let endSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let endTarget = $state.raw<{ person: Person; phone: Phone } | null>(null);
let endWithAgents = $state(false);
let endBusy = $state(false);
let endError = $state<string | null>(null);
let endAgentSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let endAgentTarget = $state.raw<{ person: Person; agent: ConnectedAgent } | null>(null);
let endAgentBusy = $state(false);
let endAgentError = $state<string | null>(null);
const sectionHeadings: Record<string, HTMLElement | undefined> = {};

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

async function loadList(showLoading = true): Promise<void> {
	const seq = ++loadSeq;
	if (showLoading) viewState = 'loading';
	const status = await sync.refresh();
	if (seq !== loadSeq) return;
	if (!status) {
		viewState = 'failed';
		return;
	}
	if (!status.account?.isOwner) {
		viewState = 'forbidden';
		return;
	}
	const result = await listPeople(sync);
	if (seq !== loadSeq) return;
	if (result.ok) {
		people = result.data;
		cardErrors = {};
		viewState = 'ready';
		return;
	}
	if (result.error === 'forbidden' || result.error === 'session') {
		viewState = 'forbidden';
	} else if (result.error === 'offline') {
		viewState = 'offline';
	} else {
		viewState = 'failed';
	}
}

function retryLoad(): void {
	if (!account) loadMessages();
	void loadList();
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
	void loadList();
	return () => {
		loadSeq++;
	};
});

async function handleNewCode(person: Person, opener: HTMLElement | null): Promise<void> {
	if (!account || codeBusyId) return;
	codeBusyId = person.id;
	const { [person.id]: _, ...rest } = cardErrors;
	cardErrors = rest;

	const result = await createCode(sync, person.id);
	codeBusyId = null;

	if (result.ok) {
		codeSheet?.open(person.name, result.data.code, result.data.expiresAt, opener);
		void loadList(false);
		return;
	}
	if (result.error === 'session' || result.error === 'forbidden') {
		viewState = 'forbidden';
		return;
	}
	cardErrors = { ...cardErrors, [person.id]: actionErrorText(account, result.error) };
}

function askEndSession(person: Person, phone: Phone, opener: HTMLElement | null): void {
	endTarget = { person, phone };
	endWithAgents = false;
	endError = null;
	endBusy = false;
	endSheet?.open(opener);
}

function askEndAgent(person: Person, agent: ConnectedAgent, opener: HTMLElement | null): void {
	endAgentTarget = { person, agent };
	endAgentError = null;
	endAgentBusy = false;
	endAgentSheet?.open(opener);
}

async function confirmEndSession(): Promise<void> {
	if (!endTarget || !account || endBusy) return;
	endBusy = true;
	endError = null;
	const { person: owner, phone } = endTarget;
	const result = await endPhone(sync, phone.id);

	if (!result.ok) {
		endBusy = false;
		if (result.error === 'session' || result.error === 'forbidden') {
			endSheet?.close();
			endTarget = null;
			viewState = 'forbidden';
			return;
		}
		endError = actionErrorText(account, result.error);
		return;
	}

	people = people.map((person) =>
		person.id === owner.id
			? { ...person, phones: person.phones.filter((item) => item.id !== phone.id) }
			: person,
	);

	if (endWithAgents) {
		for (const agent of owner.agents) {
			const agentResult = await endAgent(sync, agent.id);
			if (!agentResult.ok) {
				endBusy = false;
				if (agentResult.error === 'session' || agentResult.error === 'forbidden') {
					endSheet?.close();
					endTarget = null;
					viewState = 'forbidden';
					return;
				}
				endError = actionErrorText(account, agentResult.error);
				return;
			}
			people = people.map((person) =>
				person.id === owner.id
					? { ...person, agents: person.agents.filter((item) => item.id !== agent.id) }
					: person,
			);
		}
	}

	endBusy = false;
	endSheet?.close();
	endTarget = null;
	await tick();
	sectionHeadings[owner.id]?.focus({ preventScroll: true });
}

async function confirmEndAgent(): Promise<void> {
	if (!endAgentTarget || !account || endAgentBusy) return;
	endAgentBusy = true;
	endAgentError = null;
	const { person: owner, agent } = endAgentTarget;
	const result = await endAgent(sync, agent.id);
	endAgentBusy = false;

	if (result.ok) {
		people = people.map((person) =>
			person.id === owner.id
				? { ...person, agents: person.agents.filter((item) => item.id !== agent.id) }
				: person,
		);
		endAgentSheet?.close();
		endAgentTarget = null;
		await tick();
		sectionHeadings[owner.id]?.focus({ preventScroll: true });
		return;
	}
	if (result.error === 'session' || result.error === 'forbidden') {
		endAgentSheet?.close();
		endAgentTarget = null;
		viewState = 'forbidden';
		return;
	}
	endAgentError = actionErrorText(account, result.error);
}

async function handleInvited(
	name: string,
	code: string,
	expiresAt: number,
	opener: HTMLElement | null,
): Promise<void> {
	await tick();
	codeSheet?.open(name, code, expiresAt, opener);
	void loadList(false);
}
</script>

{#if !account && messagesFailed}
	<Screen
		title={i18n.messages.shell.failed.title}
		back={{ href: '/settings/account', label: i18n.messages.shell.tabs.settings }}
	>
		<div class="flex flex-col items-start gap-4">
			<p role="alert" class="text-base text-danger">{i18n.messages.shell.failed.text}</p>
			<Button variant="quiet" onclick={retryLoad}>{i18n.messages.shell.failed.retry}</Button>
		</div>
	</Screen>
{:else if account}
	<Screen title={account.peopleTitle} back={{ href: '/settings/account', label: account.title }}>
		{#if viewState === 'loading'}
			<Skeleton class="flex flex-col gap-4">
				<div class="h-12 w-full rounded-control bg-fill"></div>
				{#each [0, 1] as index (index)}
					<div class="flex flex-col gap-3 rounded-card bg-surface p-4">
						<div class="h-5 w-1/3 rounded-chip bg-fill"></div>
						<div class="h-4 w-2/3 rounded-chip bg-fill"></div>
						<div class="h-12 w-32 rounded-control bg-fill"></div>
					</div>
				{/each}
			</Skeleton>
		{:else if viewState === 'forbidden'}
			<div class="flex flex-col items-start gap-4">
				<p class="text-base text-ink-2">{account.notOwner}</p>
				<Button variant="quiet" href="/settings/account">{account.title}</Button>
			</div>
		{:else if viewState === 'offline' || viewState === 'failed'}
			<div class="flex flex-col items-start gap-4">
				<p
					role="alert"
					class={['text-base', viewState === 'offline' ? 'text-ink-2' : 'text-danger']}
				>
					{viewState === 'offline' ? account.offline : account.loadFailed}
				</p>
				<Button variant="quiet" onclick={retryLoad}>{account.retry}</Button>
			</div>
		{:else}
			<div class="flex flex-col gap-6">
				<Button
					variant="primary"
					onclick={(event) => inviteSheet?.open(event.currentTarget as HTMLElement)}
					class="w-full"
				>
					{account.invite}
				</Button>

				<ul class="flex flex-col gap-4">
					{#each people as person (person.id)}
						<li data-testid="person" class="flex flex-col gap-4 rounded-card bg-surface p-4">
							<div class="flex items-baseline justify-between gap-2">
								<h2
									bind:this={sectionHeadings[person.id]}
									tabindex="-1"
									class="min-w-0 text-lg font-bold tracking-tight text-ink wrap-anywhere focus:outline-none"
								>
									{person.name}
								</h2>
								{#if person.isOwner}
									<span class="shrink-0 text-sm text-ink-2">{account.you}</span>
								{/if}
							</div>

							{#if person.phones.length === 0}
								<p class="text-base text-ink-2">{account.noPhones}</p>
							{:else}
								<ul class="flex flex-col divide-y divide-line">
									{#each person.phones as phone (phone.id)}
										<li
											class="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
										>
											<div class="flex min-w-0 flex-col gap-0.5">
												<span class="truncate text-base font-medium text-ink">{phone.phone}</span>
												<span class="text-sm text-ink-2">
													{phone.current
														? account.thisPhone
														: account.lastSeen(formatLastSeen(phone.lastSeenAt, i18n.language))}
												</span>
											</div>
											{#if !phone.current}
												<Button
													variant="danger"
													class="-me-4"
													aria-label={account.endSessionLabel(phone.phone)}
													onclick={(event) =>
														askEndSession(person, phone, event.currentTarget as HTMLElement)}
												>
													{account.endSession}
												</Button>
											{/if}
										</li>
									{/each}
								</ul>
							{/if}

							{#if person.agents.length > 0}
								<ul
									class="flex flex-col divide-y divide-line"
									style={person.phones.length > 0
										? 'border-top:1px solid var(--color-line);padding-top:.5rem'
										: undefined}
								>
									{#each person.agents as agent (agent.id)}
										<li
											class="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
										>
											<div class="flex min-w-0 flex-col gap-0.5">
												<span class="truncate text-base font-medium text-ink">{agent.name}</span>
												<span class="text-sm text-ink-2">
													{agent.lastSeenAt === agent.createdAt
														? account.agents.unused
														: account.agents.lastUsed(
																formatLastSeen(agent.lastSeenAt, i18n.language),
															)}
												</span>
											</div>
											<Button
												variant="danger"
												class="-me-4"
												aria-label={account.agents.endLabel(agent.name)}
												onclick={(event) =>
													askEndAgent(person, agent, event.currentTarget as HTMLElement)}
											>
												{account.agents.end}
											</Button>
										</li>
									{/each}
								</ul>
							{/if}

							{#if person.codeExpiresAt !== null}
								<p class="text-sm text-ink-2">
									{account.codeUntil(formatExpiry(person.codeExpiresAt, i18n.language))}
								</p>
							{/if}

							{#if cardErrors[person.id]}
								<p role="alert" class="text-sm text-danger">{cardErrors[person.id]}</p>
							{/if}

							<Button
								variant="quiet"
								disabled={codeBusyId === person.id}
								onclick={(event) => void handleNewCode(person, event.currentTarget as HTMLElement)}
								class="w-full"
							>
								{person.codeExpiresAt !== null
									? account.replaceCode
									: person.phones.length > 0
										? account.anotherPhone
										: account.newCode}
							</Button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		<InviteSheet bind:this={inviteSheet} a={account} onCreated={handleInvited} />
		<CodeSheet bind:this={codeSheet} a={account} />

		<Sheet bind:this={endSheet} title={account.endSheet.title} locked={endBusy}>
			{#if endTarget}
				<div class="flex flex-col gap-4">
					<div class="-mt-2 flex flex-col gap-1 text-base">
						<p class="font-medium text-ink wrap-anywhere">
							{account.endSheet.phone(
								endTarget.person.name,
								endTarget.phone.phone,
								formatLastSeen(endTarget.phone.lastSeenAt, i18n.language),
							)}
						</p>
						<p class="text-ink-2">{account.endSheet.text}</p>
					</div>
					{#if endTarget.person.agents.length > 0}
						<label
							class="flex min-h-12 cursor-pointer items-center gap-3 text-base text-ink select-none"
						>
							<input
								type="checkbox"
								bind:checked={endWithAgents}
								disabled={endBusy}
								class="size-5 shrink-0"
								style="accent-color: var(--color-primary);"
							>
							<span>{account.agents.withPhone(endTarget.person.agents.length)}</span>
						</label>
					{/if}
					{#if endError}
						<p role="alert" class="text-sm text-danger">{endError}</p>
					{/if}
					<div class="flex flex-col gap-2">
						<Button
							variant="danger"
							disabled={endBusy}
							onclick={() => void confirmEndSession()}
							class="w-full border border-danger"
						>
							{account.endSheet.confirm}
						</Button>
						<Button
							variant="quiet"
							disabled={endBusy}
							onclick={() => endSheet?.dismiss()}
							class="w-full"
						>
							{account.endSheet.cancel}
						</Button>
					</div>
				</div>
			{/if}
		</Sheet>

		<Sheet
			bind:this={endAgentSheet}
			title={endAgentTarget ? account.agents.endTitle(endAgentTarget.agent.name) : ''}
			locked={endAgentBusy}
		>
			{#if endAgentTarget}
				<div class="flex flex-col gap-4">
					<p class="-mt-2 text-base text-ink-2">
						{account.agents.endText(endAgentTarget.person.name)}
					</p>
					{#if endAgentError}
						<p role="alert" class="text-sm text-danger">{endAgentError}</p>
					{/if}
					<div class="flex flex-col gap-2">
						<Button
							variant="danger"
							disabled={endAgentBusy}
							onclick={() => void confirmEndAgent()}
							class="w-full border border-danger"
						>
							{account.agents.end}
						</Button>
						<Button
							variant="quiet"
							disabled={endAgentBusy}
							onclick={() => endAgentSheet?.dismiss()}
							class="w-full"
						>
							{account.endSheet.cancel}
						</Button>
					</div>
				</div>
			{/if}
		</Sheet>
	</Screen>
{/if}
