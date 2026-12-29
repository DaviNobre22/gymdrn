import { database } from '#lib/db/index.ts';
import type { Database } from '#lib/db/types.ts';
import type { CallResult, Engine, PhoneStatus, SignInResult } from './engine';
import { createScheduler, type SyncPhase } from './scheduler';

let status = $state.raw<PhoneStatus | null>(null);
let phase = $state<SyncPhase>('idle');
let received = $state(0);
let firstDownload = $state(false);
let loadError = $state(false);
let awaitingFirstSync = false;

let enginePromise: Promise<Engine> | null = null;
let dbRef: Database | null = null;

function loadEngine(): Promise<Engine> {
	if (!enginePromise) {
		enginePromise = Promise.all([database(), import('./engine')])
			.then(([db, mod]) => {
				dbRef = db;
				return mod.createEngine(db, {
					onReceived: () => {
						received++;
						// For the first screen, which must not load any of this.
						dispatchEvent(new Event('gymdrn:received'));
					},
				});
			})
			.catch((error: unknown) => {
				enginePromise = null;
				throw error;
			});
	}
	return enginePromise;
}

const scheduler = createScheduler({
	getEngine: loadEngine,
	isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
	isVisible: () =>
		typeof document === 'undefined' ? true : document.visibilityState === 'visible',
	attach(handlers) {
		const savedHandler = () => handlers.onSaved();
		let attachedDb: Database | null = null;
		let detached = false;

		if (dbRef) {
			attachedDb = dbRef;
			dbRef.onSaved = savedHandler;
		} else {
			void database()
				.then((db) => {
					if (detached) return;
					dbRef = db;
					attachedDb = db;
					db.onSaved = savedHandler;
				})
				.catch(() => {});
		}

		window.addEventListener('online', handlers.onOnline);
		document.addEventListener('visibilitychange', handlers.onVisibility);

		return () => {
			detached = true;
			if (attachedDb && attachedDb.onSaved === savedHandler) attachedDb.onSaved = null;
			window.removeEventListener('online', handlers.onOnline);
			document.removeEventListener('visibilitychange', handlers.onVisibility);
		};
	},
	callbacks: {
		onStatus(next) {
			status = next;
			if (!next.account) {
				awaitingFirstSync = false;
				firstDownload = false;
			} else if (awaitingFirstSync || next.lastSyncedAt === null) {
				firstDownload = true;
			}
		},
		onPhase(next) {
			phase = next;
		},
		onFirstSyncDone() {
			awaitingFirstSync = false;
			firstDownload = false;
		},
		onEnded() {
			awaitingFirstSync = false;
			firstDownload = false;
		},
		onLoadError(failed) {
			loadError = failed;
		},
	},
});

export const sync = {
	get status(): PhoneStatus | null {
		return status;
	},
	get phase(): SyncPhase {
		return phase;
	},
	get received(): number {
		return received;
	},
	get firstDownload(): boolean {
		return firstDownload;
	},
	get loadError(): boolean {
		return loadError;
	},
	start(): Promise<boolean> {
		return scheduler.start();
	},
	refresh(): Promise<PhoneStatus | null> {
		return scheduler.refresh();
	},
	stop(): void {
		scheduler.stop();
	},
	async now(): Promise<void> {
		await scheduler.now();
	},
	async signIn(code: string, phone: string): Promise<SignInResult> {
		let engine: Engine;
		try {
			engine = await loadEngine();
			loadError = false;
		} catch {
			loadError = true;
			return 'failed';
		}
		const result = await engine.signIn(code, phone);
		if (result === 'ok') {
			awaitingFirstSync = true;
			firstDownload = true;
			await scheduler.afterSignIn();
		}
		return result;
	},
	/** Rejects when the phone couldn't save it: still signed in, and still syncing. */
	async signOut(): Promise<void> {
		const engine = await loadEngine();
		await engine.signOut();
		scheduler.stop();
		awaitingFirstSync = false;
		firstDownload = false;
		await scheduler.refresh();
	},
	async call(method: string, path: string, body?: unknown): Promise<CallResult> {
		let engine: Engine;
		try {
			engine = await loadEngine();
			loadError = false;
		} catch {
			loadError = true;
			return { ok: false, error: 'failed' };
		}
		const result = await engine.call(method, path, body);
		if (!result.ok && result.error === 'session') {
			scheduler.stop();
			awaitingFirstSync = false;
			firstDownload = false;
			await scheduler.refresh();
		}
		return result;
	},
};
