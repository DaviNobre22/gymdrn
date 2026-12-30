import type { Page } from '@playwright/test';

declare global {
	interface Window {
		/** What happens to writes of sets: kept waiting, or aborted after they were accepted. */
		writes?: 'hold' | 'abort';
	}
}

/** Lets a test hold back, or abort, the writes of sets after the phone accepted them. */
export async function controlWrites(page: Page) {
	await page.addInitScript(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (...args) {
			const request = put.apply(this, args);
			if (this.name === 'sets' && window.writes) {
				const wait = () => {
					if (window.writes === 'abort') this.transaction.abort();
					// Another request keeps the transaction from finishing.
					else if (window.writes === 'hold') this.count().onsuccess = wait;
				};
				request.addEventListener('success', wait);
			}
			return request;
		};
	});
}
