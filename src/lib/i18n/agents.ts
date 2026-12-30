import type { Language } from './language';

export type AgentsMessages = typeof import('./en/agents').agents;

const LOADERS: Record<Language, () => Promise<AgentsMessages>> = {
	en: async () => (await import('./en/agents')).agents,
	pt: async () => (await import('./pt/agents')).agents,
};

const cache = new Map<Language, AgentsMessages>();

export async function loadAgentsMessages(language: Language): Promise<AgentsMessages> {
	const cached = cache.get(language);
	if (cached) return cached;
	const loaded = await LOADERS[language]();
	cache.set(language, loaded);
	return loaded;
}
