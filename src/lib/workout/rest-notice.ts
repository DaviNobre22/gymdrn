/** Shared with the service worker, so it must not import anything. */

/** Not `gymdrn-`: a new version of the app removes every other cache that starts like that. */
const CACHE = 'rest-notice';
const PLACE = '/rest-notice';

/** Also what a new notification takes the place of. */
export const REST_TAG = 'rest';

export interface RestNotice {
	title: string;
	body: string;
}

/** What to show when the rest ends. The push itself is empty: the text never leaves the phone. */
export async function keepNotice(notice: RestNotice): Promise<void> {
	const cache = await caches.open(CACHE);
	await cache.put(PLACE, Response.json(notice));
}

export async function readNotice(): Promise<RestNotice> {
	try {
		const kept = await (await caches.open(CACHE)).match(PLACE);
		if (kept) return (await kept.json()) as RestNotice;
	} catch {
		// Phones take the permission away from an app that gets a push and shows nothing.
	}
	return { title: 'gymdrn', body: '' };
}
