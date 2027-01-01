import { i18n } from '#lib/i18n/index.svelte.ts';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ parent }) => {
	await parent();
	await i18n.loadExercises();
};
