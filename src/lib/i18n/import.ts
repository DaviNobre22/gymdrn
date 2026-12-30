import type { Language } from './language';

export type ImportMessages = typeof import('./en/import').importMessages;

const LOADERS: Record<Language, () => Promise<ImportMessages>> = {
	en: async () => (await import('./en/import')).importMessages,
	pt: async () => (await import('./pt/import')).importMessages,
};

const cache = new Map<Language, ImportMessages>();

export async function loadImportMessages(language: Language): Promise<ImportMessages> {
	const cached = cache.get(language);
	if (cached) return cached;
	const loaded = await LOADERS[language]();
	cache.set(language, loaded);
	return loaded;
}
