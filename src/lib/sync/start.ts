import { database } from '#lib/db/index.ts';
import { readSetting } from '#lib/storage.ts';

async function boot(): Promise<void> {
	try {
		// Also signed out: signing in again doesn't open the app again.
		if (readSetting('restPush')) {
			void import('#lib/workout/rest-push.svelte.ts').then((push) => push.startRestPush());
		}
		const db = await database();
		const account: { value?: unknown } | undefined = await db.transact(
			['meta'],
			'readonly',
			undefined,
			(tx) => tx.objectStore('meta').get('account'),
		);
		if (!account?.value) return;
		const { sync } = await import('./sync.svelte');
		if (await sync.start()) return;
	} catch {
		// Nothing on screen depends on this.
	}
	// The same function is only ever added once, however often this fails.
	addEventListener('online', boot, { once: true });
	document.addEventListener('visibilitychange', boot, { once: true });
}

/** Once the screen is usable. This is the only part of sync in the first load, so keep it tiny. */
export function startSync(): void {
	const run = () => {
		navigator.storage?.persist?.().catch(() => {});
		void boot();
	};
	// Safari has no requestIdleCallback.
	if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2000 });
	else setTimeout(run, 200);
}
