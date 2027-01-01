import type { Language } from './language';

export type NutritionMessages = typeof import('./en/nutrition').nutrition;

const LOADERS: Record<Language, () => Promise<NutritionMessages>> = {
	en: async () => (await import('./en/nutrition')).nutrition,
	pt: async () => (await import('./pt/nutrition')).nutrition,
};

export const loadNutritionMessages = (language: Language): Promise<NutritionMessages> =>
	LOADERS[language]();
