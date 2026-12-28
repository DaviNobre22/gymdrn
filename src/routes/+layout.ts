import { i18n } from '#lib/i18n/index.svelte.ts';
import type { LayoutLoad } from './$types';

// The data lives on the phone, so there is nothing to render on a server.
export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async () => {
	await i18n.load();
};
