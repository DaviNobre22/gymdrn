import { readSetting, writeSetting } from '#lib/storage.ts';
import { type Language, type LanguageChoice, pickLanguage } from './language';

export type Messages = typeof import('./en');

const KEY = 'language';
const LOADERS: Record<Language, () => Promise<Messages>> = {
	en: () => import('./en'),
	pt: () => import('./pt'),
};

function parseChoice(value: string | null): LanguageChoice {
	return value === 'en' || value === 'pt' ? value : 'system';
}

let choice = $state<LanguageChoice>(parseChoice(readSetting(KEY)));
let language = $state<Language>('en');
let current = $state.raw<Messages | null>(null);
let version = 0;

async function apply(nextChoice: LanguageChoice): Promise<boolean> {
	const nextLanguage = pickLanguage(nextChoice, navigator.languages);
	const request = ++version;
	const loaded = await LOADERS[nextLanguage]();
	// Ignore an older load if the user switched again before it finished.
	if (request !== version) return false;
	language = nextLanguage;
	current = loaded;
	document.documentElement.lang = nextLanguage;
	return true;
}

export const i18n = {
	get choice() {
		return choice;
	},
	get language() {
		return language;
	},
	get messages(): Messages {
		if (!current) throw new Error('Messages not loaded');
		return current;
	},
	async load() {
		await apply(choice);
	},
	async set(next: LanguageChoice) {
		const previous = choice;
		choice = next;
		try {
			if (await apply(next)) writeSetting(KEY, next);
		} catch {
			if (choice === next) choice = previous;
		}
	},
	async sync() {
		if (choice !== 'system') return;
		try {
			await apply(choice);
		} catch {
			// Keep the currently loaded messages when the system language can't be loaded.
		}
	},
};
