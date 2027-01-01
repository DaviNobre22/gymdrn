import { i18n } from '#lib/i18n/index.svelte.ts';
import { loadNutritionMessages } from '#lib/i18n/nutrition.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
	await parent();
	return { text: await loadNutritionMessages(i18n.language) };
};
