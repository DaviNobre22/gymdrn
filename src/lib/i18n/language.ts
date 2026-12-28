export type Language = 'en' | 'pt';
export type LanguageChoice = 'system' | Language;

function isLanguage(value: string | null): value is Language {
	return value === 'en' || value === 'pt';
}

/** The language to show: the saved choice if it's valid, else the phone's first one we have, else English. */
export function pickLanguage(choice: string | null, phone: readonly string[]): Language {
	if (isLanguage(choice)) return choice;
	for (const entry of phone) {
		const base = entry.toLowerCase().split('-')[0] ?? null;
		if (isLanguage(base)) return base;
	}
	return 'en';
}
