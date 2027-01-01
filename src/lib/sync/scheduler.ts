import type { Engine, PhoneStatus } from './engine';

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'failed';

export const SAVE_DEBOUNCE_MS = 2_000;
export const RETRY_DELAYS_MS = [5_000, 30_000, 2 * 60_000, 10 * 60_000] as const;

export interface SchedulerCallbacks {
	onStatus(status: PhoneStatus): void;
	onPhase(phase: SyncPhase): void;
	onFirstSyncDone(): void;
	onEnded(): void;
	onLoadError?(failed: boolean): void;
}

export interface SchedulerDeps {
	getEngine(): Promise<Engine>;
	isOnline(): boolean;
	isVisible(): boolean;
	/** Subscribes to saves, online and visibility changes. Returns an unsubscribe function. */
	attach(handlers: { onSaved(): void; onOnline(): void; onVisibility(): void }): () => void;
	callbacks: SchedulerCallbacks;
}

export interface Scheduler {
	start(): Promise<boolean>;
	/** Refreshes status without running sync; returns the latest status or null on load failure. */
	refresh(): Promise<PhoneStatus | null>;
	/** Starts scheduling and triggers the first run right after signing in. */
	afterSignIn(): Promise<void>;
	/** Retries refused documents and runs sync now. */
	now(): Promise<void>;
	stop(): void;
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
	const { callbacks } = deps;
	let active = false;
	let running = false;
	let rerun = false;
	let retryRefusedPending = false;
	let failures = 0;
	let generation = 0;
	let statusSeq = 0;
	let lastStatus: PhoneStatus | null = null;
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	let detach: (() => void) | null = null;

	function clearDebounce(): void {
		if (debounceTimer !== null) {
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}
	}

	function clearRetry(): void {
		if (retryTimer !== null) {
			clearTimeout(retryTimer);
			retryTimer = null;
		}
	}

	function detachListeners(): void {
		if (detach) {
			detach();
			detach = null;
		}
	}

	function attachListeners(): void {
		if (detach) return;
		detach = deps.attach({
			onSaved: handleSaved,
			onOnline: handleOnline,
			onVisibility: handleVisibility,
		});
	}

	function scheduleRetry(): void {
		clearRetry();
		if (!active || !deps.isVisible() || !deps.isOnline()) return;
		const delay =
			RETRY_DELAYS_MS[Math.min(Math.max(0, failures - 1), RETRY_DELAYS_MS.length - 1)] ??
			RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
		const gen = generation;
		retryTimer = setTimeout(() => {
			retryTimer = null;
			if (!active || gen !== generation || !deps.isVisible() || !deps.isOnline()) return;
			void runLoop();
		}, delay);
	}

	async function readStatus(engine: Engine, gen: number): Promise<PhoneStatus | null> {
		const seq = ++statusSeq;
		try {
			const next = await engine.status();
			// An older answer is still true for whoever asked, but must not replace a newer one.
			if (seq === statusSeq && gen === generation) {
				lastStatus = next;
				callbacks.onStatus(next);
			}
			return next;
		} catch {
			return null;
		}
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
	async function runLoop(): Promise<void> {
		if (!active) return;
		if (running) {
			rerun = true;
			return;
		}
		if (!deps.isOnline()) {
			clearDebounce();
			clearRetry();
			callbacks.onPhase('offline');
			return;
		}

		clearDebounce();
		clearRetry();
		const gen = generation;
		running = true;
		callbacks.onPhase('syncing');

		try {
			let engine: Engine;
			try {
				engine = await deps.getEngine();
				callbacks.onLoadError?.(false);
			} catch {
				if (gen !== generation || !active) return;
				callbacks.onLoadError?.(true);
				failures++;
				callbacks.onPhase('failed');
				scheduleRetry();
				return;
			}

			while (active && gen === generation) {
				if (!deps.isOnline()) {
					rerun = false;
					retryRefusedPending = false;
					callbacks.onPhase('offline');
					break;
				}
				if (retryRefusedPending) {
					retryRefusedPending = false;
					await engine.retryRefused();
					if (!active || gen !== generation) break;
				}
				const result = await engine.run();
				if (gen !== generation) break;
				await readStatus(engine, gen);
				if (gen !== generation) break;

				if (result === 'signed-out' || result === 'ended') {
					stop();
					if (result === 'ended') callbacks.onEnded();
					break;
				}
				if (!active) break;

				if (result === 'synced') {
					failures = 0;
					callbacks.onFirstSyncDone();
					if (rerun) {
						rerun = false;
						continue;
					}
					callbacks.onPhase('idle');
					break;
				}
				if (result === 'offline') {
					rerun = false;
					retryRefusedPending = false;
					failures++;
					callbacks.onPhase('offline');
					// With a weak signal the browser says it is online, and no event tells when it is back.
					scheduleRetry();
					break;
				}
				rerun = false;
				retryRefusedPending = false;
				failures++;
				callbacks.onPhase('failed');
				scheduleRetry();
				break;
			}
		} catch {
			if (gen !== generation || !active) return;
			rerun = false;
			retryRefusedPending = false;
			failures++;
			callbacks.onPhase('failed');
			scheduleRetry();
		} finally {
			if (gen === generation) running = false;
		}
	}

	function handleSaved(): void {
		const gen = generation;
		void deps
			.getEngine()
			.then((engine) => readStatus(engine, gen))
			.catch(() => {});

		if (!active) return;
		if (running) {
			rerun = true;
			return;
		}
		clearDebounce();
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			if (!active || gen !== generation) return;
			if (!deps.isOnline()) {
				callbacks.onPhase('offline');
				return;
			}
			void runLoop();
		}, SAVE_DEBOUNCE_MS);
	}

	function handleOnline(): void {
		if (!active) return;
		failures = 0;
		clearRetry();
		clearDebounce();
		void runLoop();
	}

	function handleVisibility(): void {
		if (!active) return;
		if (deps.isVisible()) {
			clearRetry();
			if (!deps.isOnline()) {
				callbacks.onPhase('offline');
				return;
			}
			void runLoop();
			return;
		}
		clearRetry();
		const hasPending = debounceTimer !== null || (lastStatus?.waiting ?? 0) > 0;
		if (hasPending) {
			clearDebounce();
			if (running) rerun = true;
			else void runLoop();
		}
	}

	function stop(): void {
		generation++;
		active = false;
		running = false;
		rerun = false;
		retryRefusedPending = false;
		failures = 0;
		clearDebounce();
		clearRetry();
		detachListeners();
		callbacks.onPhase('idle');
	}

	async function refresh(): Promise<PhoneStatus | null> {
		const gen = generation;
		let engine: Engine;
		try {
			engine = await deps.getEngine();
			callbacks.onLoadError?.(false);
		} catch {
			if (gen === generation) callbacks.onLoadError?.(true);
			return null;
		}
		return readStatus(engine, gen);
	}

	async function start(): Promise<boolean> {
		if (active) return true;
		const status = await refresh();
		if (!status) return false;
		if (!status.account) {
			stop();
			return true;
		}
		active = true;
		attachListeners();
		if (!deps.isOnline()) {
			callbacks.onPhase('offline');
		} else {
			void runLoop();
		}
		return true;
	}

	async function afterSignIn(): Promise<void> {
		generation++;
		clearDebounce();
		clearRetry();
		running = false;
		rerun = false;
		retryRefusedPending = false;
		failures = 0;
		const status = await refresh();
		if (!status?.account) {
			stop();
			return;
		}
		active = true;
		attachListeners();
		if (!deps.isOnline()) {
			callbacks.onPhase('offline');
		} else {
			void runLoop();
		}
	}

	async function now(): Promise<void> {
		if (!active) return;
		failures = 0;
		clearDebounce();
		clearRetry();
		retryRefusedPending = true;
		await runLoop();
	}

	return { start, refresh, afterSignIn, now, stop };
}
