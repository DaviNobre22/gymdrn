import { readSetting, writeSetting } from '#lib/storage.ts';
import { type Language, type LanguageChoice, pickLanguage } from './language';

export type Messages = typeof import('./en');

type ExerciseMessages = typeof import('./en/exercises').exercises;

const KEY = 'language';
const LOADERS: Record<Language, () => Promise<Messages>> = {
	en: () => import('./en'),
	pt: () => import('./pt'),
};
const EXERCISE_LOADERS: Record<Language, () => Promise<ExerciseMessages>> = {
	en: async () => (await import('./en/exercises')).exercises,
	pt: async () => (await import('./pt/exercises')).exercises,
};

function parseChoice(value: string | null): LanguageChoice {
	return value === 'en' || value === 'pt' ? value : 'system';
}

let choice = $state<LanguageChoice>(parseChoice(readSetting(KEY)));
let language = $state<Language>('en');
let current = $state.raw<Messages | null>(null);
let exercises = $state.raw<ExerciseMessages | null>(null);
let wantsExercises = false;
let version = 0;

async function apply(nextChoice: LanguageChoice): Promise<boolean> {
	const nextLanguage = pickLanguage(nextChoice, navigator.languages);
	const request = ++version;
	const loaded = await LOADERS[nextLanguage]();
	// Asked only now: a screen may have wanted them while the line above was waiting.
	const words = wantsExercises ? await EXERCISE_LOADERS[nextLanguage]() : null;
	// Ignore an older load if the user switched again before it finished.
	if (request !== version) return false;
	language = nextLanguage;
	current = loaded;
	exercises = words;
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
	/** The words of the exercise library. Only after `loadExercises`, so the first load goes without. */
	get exercises(): ExerciseMessages {
		if (!exercises) throw new Error('Exercise messages not loaded');
		return exercises;
	},
	async load() {
		await apply(choice);
	},
	/** For the `load` of every screen that shows `exercises`. */
	async loadExercises() {
		wantsExercises = true;
		while (!exercises) {
			const wanted = language;
			const words = await EXERCISE_LOADERS[wanted]();
			if (wanted === language) exercises = words;
		}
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
