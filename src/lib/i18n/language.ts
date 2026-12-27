export type Language = 'en' | 'pt';

/** The language to show: the saved choice if it's valid, else the phone's first one we have, else English. */
export function pickLanguage(_choice: string | null, _phone: readonly string[]): Language {
	throw new Error('not implemented');
}
