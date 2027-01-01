import { redirect } from '@sveltejs/kit';
import { database } from '#lib/db/index.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { LayoutLoad } from './$types';

// The data lives on the phone, so there is nothing to render on a server.
export const ssr = false;
export const prerender = false;

/** A phone that can't answer must not keep the app closed: Today has a way to the workout too. */
const MOST_MS = 1000;

async function hasOpenWorkout(): Promise<boolean> {
	const late = new Promise<false>((done) => setTimeout(done, MOST_MS, false));
	const open = database().then(async (db) => !!(await db.openWorkout()));
	return Promise.race([open, late]).catch(() => false);
}

// Runs only when the app opens, because the address isn't tracked: the tab always opens Today.
export const load: LayoutLoad = async ({ untrack, url }) => {
	const isHome = untrack(() => url.pathname === '/');
	const [isOpen] = await Promise.all([isHome && hasOpenWorkout(), i18n.load()]);
	if (isOpen) redirect(307, '/workout');
};
