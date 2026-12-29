import { type AccountMessages, loadAccountMessages } from '#lib/i18n/account.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
	await parent();
	let account: AccountMessages | null = null;
	try {
		account = await loadAccountMessages(i18n.language);
	} catch {
		account = null;
	}
	return { account };
};
