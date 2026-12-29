<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { LanguageChoice } from '#lib/i18n/language.ts';
import { type ThemeChoice, theme } from '#lib/theme.svelte.ts';
import Choice, { type ChoiceOption } from '#lib/ui/Choice.svelte';
import Screen from '#lib/ui/Screen.svelte';
import { LENGTHS, rest } from '#lib/workout/rest.svelte.ts';
import { formatTime } from '#lib/workout/values.ts';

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

<Screen title={i18n.messages.shell.tabs.settings}>
	<div class="flex flex-col gap-8">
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
