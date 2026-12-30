import { type AgentsMessages, loadAgentsMessages } from '#lib/i18n/agents.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
	await parent();
	let agents: AgentsMessages | null = null;
	try {
		agents = await loadAgentsMessages(i18n.language);
	} catch {
		agents = null;
	}
	return { agents };
};
