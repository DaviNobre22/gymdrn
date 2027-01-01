<script lang="ts">
import { type AccountMessages, loadAccountMessages } from '#lib/i18n/account.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { LanguageChoice } from '#lib/i18n/language.ts';
import { shortStatusText } from '#lib/sync/format.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import { type ThemeChoice, theme } from '#lib/theme.svelte.ts';
import Choice, { type ChoiceOption } from '#lib/ui/Choice.svelte';
import Screen from '#lib/ui/Screen.svelte';
import RestPushChoice from '#lib/workout/RestPushChoice.svelte';
import { LENGTHS, rest } from '#lib/workout/rest.svelte.ts';
import { formatTime } from '#lib/workout/values.ts';
import '#lib/ui/exercise-row.css';
import type { PageProps } from './$types';

const SYNC_SHOW_DELAY_MS = 400;

let { data }: PageProps = $props();

let account = $state.raw<AccountMessages | null>(null);
let accountFailed = $state(false);
let showSyncing = $state(false);
let messagesSeq = 0;

function loadMessages(): void {
	const seq = ++messagesSeq;
	const lang = i18n.language;
	loadAccountMessages(lang)
		.then((loaded) => {
			if (seq !== messagesSeq) return;
			account = loaded;
			accountFailed = false;
		})
		.catch(() => {
			if (seq !== messagesSeq) return;
			account = null;
			accountFailed = true;
		});
}

$effect(() => {
	const lang = i18n.language;
	if (data.account && account === null && !accountFailed) {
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

const statusLine = $derived(
	account && sync.status ? shortStatusText(account, sync.status, sync.phase, showSyncing) : '',
);

const themeOptions = $derived<readonly ChoiceOption<ThemeChoice>[]>([
	{ value: 'system', label: i18n.messages.settings.theme.system },
	{ value: 'light', label: i18n.messages.settings.theme.light },
	{ value: 'dark', label: i18n.messages.settings.theme.dark },
]);

const languageOptions = $derived<readonly ChoiceOption<LanguageChoice>[]>([
	{ value: 'system', label: i18n.messages.settings.language.system },
	{ value: 'pt', label: 'Português', lang: 'pt' },
	{ value: 'en', label: 'English', lang: 'en' },
]);

const restOptions: readonly ChoiceOption<string>[] = LENGTHS.map((seconds) => ({
	value: String(seconds),
	label: formatTime(seconds),
}));
</script>

<Screen
	title={i18n.messages.shell.tabs.settings}
	back={{ href: '/today', label: i18n.messages.shell.tabs.today }}
>
	<div class="flex flex-col gap-8">
		{#if account}
			<div class="flex flex-col gap-3">
				<a
					href="/settings/account"
					class="exercise-row pressable opens min-h-16 rounded-card bg-surface py-3"
				>
					<span class="truncate text-base leading-[1.15] font-[560] text-ink">{account.title}</span>
					<span class="min-h-4 truncate text-[13px] leading-4 text-ink-2">{statusLine}</span>
				</a>
				<a
					href="/settings/import"
					class="exercise-row pressable opens min-h-16 rounded-card bg-surface py-3"
				>
					<span class="truncate text-base leading-[1.15] font-[560] text-ink"
						>{account.hevy.title}</span
					>
					<span class="min-h-4 truncate text-[13px] leading-4 text-ink-2">{account.hevy.hint}</span>
				</a>
				<a
					href="/settings/agents"
					class="exercise-row pressable opens min-h-16 rounded-card bg-surface py-3"
				>
					<span class="truncate text-base leading-[1.15] font-[560] text-ink"
						>{account.agents.title}</span
					>
					<span class="min-h-4 truncate text-[13px] leading-4 text-ink-2"
						>{account.agents.hint}</span
					>
				</a>
			</div>
		{:else if accountFailed}
			<button
				type="button"
				onclick={loadMessages}
				class="raised pressable flex min-h-12 w-full items-center justify-between gap-2 rounded-card px-4 py-3 text-start text-sm text-ink-2"
			>
				<span>{i18n.messages.shell.failed.title}</span>
				<span class="font-[560] text-ink">{i18n.messages.shell.failed.retry}</span>
			</button>
		{/if}
		<Choice
			label={i18n.messages.settings.rest.label}
			options={restOptions}
			bind:value={
				() => String(rest.length),
				(next) => {
					rest.length = Number(next);
				}
			}
		/>
		{#if account}
			<RestPushChoice messages={account.restPush} />
		{/if}
		<Choice
			label={i18n.messages.settings.theme.label}
			options={themeOptions}
			bind:value={() => theme.choice, (next) => theme.set(next)}
		/>
		<Choice
			label={i18n.messages.settings.language.label}
			options={languageOptions}
			bind:value={
				() => i18n.choice,
				(next) => {
					void i18n.set(next);
				}
			}
		/>
	</div>
</Screen>
