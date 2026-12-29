import { database } from '#lib/db/index.ts';

async function requestPersist(): Promise<void> {
	try {
		const storage = navigator.storage;
		if (!storage?.persisted || !storage.persist) return;
		if (!(await storage.persisted())) await storage.persist();
	} catch {
		// Ignore unsupported or denied storage APIs.
	}
}

async function hasAccount(): Promise<boolean> {
	const db = await database();
	const account = await db.transact(['meta'], 'readonly', undefined, async (tx) => {
		const row = (await tx.objectStore('meta').get('account')) as { value?: unknown } | undefined;
		return row?.value ?? null;
	});
	return Boolean(account);
}

/** Schedules persistent storage and lazy sync startup once the browser is idle. */
export function startSync(): () => void {
	let stopped = false;
	let started = false;
	let listening = false;
	let idleId: number | null = null;
	let timerId: ReturnType<typeof setTimeout> | null = null;

	function stopRetry(): void {
		if (!listening) return;
		listening = false;
		window.removeEventListener('online', retry);
		document.removeEventListener('visibilitychange', onVisibility);
	}

	function onVisibility(): void {
		if (document.visibilityState === 'visible') retry();
	}

	function retry(): void {
		if (stopped || started) return;
		void boot();
	}

	function watchRetry(): void {
		if (stopped || started || listening) return;
		listening = true;
		window.addEventListener('online', retry);
		document.addEventListener('visibilitychange', onVisibility);
	}

	async function boot(): Promise<void> {
		if (stopped || started) return;
		try {
			if (!(await hasAccount()) || stopped) {
				started = true;
				stopRetry();
				return;
			}
			const { sync } = await import('./sync.svelte');
			if (stopped) return;
			if (await sync.start()) {
				started = true;
				stopRetry();
			} else {
				watchRetry();
			}
		} catch {
			watchRetry();
		}
	}

	const run = () => {
		idleId = null;
		timerId = null;
		if (stopped) return;
		void requestPersist();
		void boot();
	};

	if (typeof requestIdleCallback === 'function') {
		idleId = requestIdleCallback(run, { timeout: 2000 });
	} else {
		timerId = setTimeout(run, 200);
	}

	return () => {
		stopped = true;
		if (idleId !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
		if (timerId !== null) clearTimeout(timerId);
		stopRetry();
	};
}
