import { i18n } from '#lib/i18n/index.svelte.ts';
import type { PageLoad } from './$types';

// Also as soon as `preloadCode` brings this file, so the tap that opens the screen finds them ready.
void i18n.loadExercises().catch(() => {});

export const load: PageLoad = async ({ parent }) => {
	await parent();
	await i18n.loadExercises();
};
