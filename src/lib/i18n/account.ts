import type { Language } from './language';

export type AccountMessages = typeof import('./en/account').account;

const LOADERS: Record<Language, () => Promise<AccountMessages>> = {
	en: async () => (await import('./en/account')).account,
	pt: async () => (await import('./pt/account')).account,
};

const cache = new Map<Language, AccountMessages>();

export async function loadAccountMessages(language: Language): Promise<AccountMessages> {
	const cached = cache.get(language);
	if (cached) return cached;
	const loaded = await LOADERS[language]();
	cache.set(language, loaded);
	return loaded;
}
