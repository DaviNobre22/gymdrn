import { type ImportMessages, loadImportMessages } from '#lib/i18n/import.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
	await parent();
	let messages: ImportMessages | null = null;
	try {
		messages = await loadImportMessages(i18n.language);
	} catch {
		messages = null;
	}
	return { messages };
};
