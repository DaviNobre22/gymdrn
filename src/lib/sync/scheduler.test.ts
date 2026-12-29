import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Engine, PhoneStatus, RunResult } from './engine';
import { createScheduler, RETRY_DELAYS_MS, SAVE_DEBOUNCE_MS, type SyncPhase } from './scheduler';

function makeStatus(overrides: Partial<PhoneStatus> = {}): PhoneStatus {
	return {
		account: { userId: 'u1', name: 'Ana', isOwner: false },
		ended: false,
		wasSignedIn: true,
		waiting: 0,
		refused: 0,
		underWay: false,
		lastSyncedAt: 1000,
		...overrides,
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

function setup(options: { online?: boolean; visible?: boolean; status?: PhoneStatus } = {}) {
	let online = options.online ?? true;
	let visible = options.visible ?? true;
	let currentStatus = options.status ?? makeStatus();
	let runImpl: () => Promise<RunResult> = () => Promise.resolve('synced');
	let attached = 0;
	let detached = 0;
	let handlers: { onSaved(): void; onOnline(): void; onVisibility(): void } | null = null;
	const phases: SyncPhase[] = [];
	const statuses: PhoneStatus[] = [];
	let firstSyncDone = 0;
	let ended = 0;
	const loadErrors: boolean[] = [];

	const engine: Engine = {
		signIn: vi.fn().mockResolvedValue('ok'),
		signOut: vi.fn().mockResolvedValue(undefined),
		run: vi.fn(() => runImpl()),
		retryRefused: vi.fn().mockResolvedValue(undefined),
		status: vi.fn(() => Promise.resolve(currentStatus)),
		call: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
	};

	const scheduler = createScheduler({
		getEngine: () => Promise.resolve(engine),
		isOnline: () => online,
		isVisible: () => visible,
		attach(h) {
			attached++;
			handlers = h;
			return () => {
				detached++;
				handlers = null;
			};
		},
		callbacks: {
			onStatus: (s) => statuses.push(s),
			onPhase: (p) => phases.push(p),
			onFirstSyncDone: () => {
				firstSyncDone++;
			},
			onEnded: () => {
				ended++;
			},
			onLoadError: (failed) => loadErrors.push(failed),
		},
	});

	return {
		scheduler,
		engine,
		phases,
		statuses,
		loadErrors,
		get attached() {
			return attached;
		},
		get detached() {
			return detached;
		},
		get handlers() {
			return handlers;
		},
		get firstSyncDone() {
			return firstSyncDone;
		},
		get ended() {
			return ended;
		},
		setOnline(value: boolean) {
			online = value;
		},
		setVisible(value: boolean) {
			visible = value;
		},
		setStatus(next: PhoneStatus) {
			currentStatus = next;
		},
		setRun(fn: () => Promise<RunResult>) {
			runImpl = fn;
		},
	};
}

async function flush(): Promise<void> {
	for (let i = 0; i < 6; i++) await Promise.resolve();
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

test('does not attach or run without an account', async () => {
	const t = setup({ status: makeStatus({ account: null }) });
	await t.scheduler.start();
	await flush();
	expect(t.attached).toBe(0);
	expect(t.engine.run).not.toHaveBeenCalled();
	expect(t.phases.at(-1)).toBe('idle');
});

test('debounces saves and never runs two syncs at once, rerunning once for a save during a run', async () => {
	const t = setup();
	const first = deferred<RunResult>();
	const second = deferred<RunResult>();
	let calls = 0;
	t.setRun(() => {
		calls++;
		return calls === 1 ? first.promise : second.promise;
	});

	await t.scheduler.start();
	await flush();
	expect(calls).toBe(1);
	expect(t.phases.at(-1)).toBe('syncing');

	// Multiple saves while running trigger exactly one follow-up run.
	t.setStatus(makeStatus({ waiting: 2 }));
	t.handlers?.onSaved();
	t.handlers?.onSaved();
	t.handlers?.onSaved();
	await flush();
	expect(calls).toBe(1);
	expect(t.statuses.at(-1)?.waiting).toBe(2);

	first.resolve('synced');
	await flush();
	expect(calls).toBe(2);
	expect(t.firstSyncDone).toBe(1);

	t.setStatus(makeStatus({ waiting: 0 }));
	second.resolve('synced');
	await flush();
	expect(calls).toBe(2);
	expect(t.phases.at(-1)).toBe('idle');
	expect(t.statuses.at(-1)?.waiting).toBe(0);

	// Saves while idle debounce by 2 s from the last save.
	t.setRun(() => Promise.resolve('synced'));
	t.handlers?.onSaved();
	await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 100);
	t.handlers?.onSaved();
	await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 100);
	expect(t.engine.run).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(100);
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(3);
});

test('retries failed runs with 5 s, 30 s, 2 min, then 10 min delays while visible and online', async () => {
	const t = setup();
	t.setRun(() => Promise.resolve('failed'));
	await t.scheduler.start();
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(1);
	expect(t.phases.at(-1)).toBe('failed');

	for (const [index, delay] of RETRY_DELAYS_MS.entries()) {
		await vi.advanceTimersByTimeAsync(delay - 1);
		expect(t.engine.run).toHaveBeenCalledTimes(index + 1);
		await vi.advanceTimersByTimeAsync(1);
		await flush();
		expect(t.engine.run).toHaveBeenCalledTimes(index + 2);
	}

	// Stays at 10 min after reaching the cap.
	const lastDelay = RETRY_DELAYS_MS[3];
	await vi.advanceTimersByTimeAsync(lastDelay);
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 2);

	// Stops retrying while hidden.
	t.setVisible(false);
	t.handlers?.onVisibility();
	await vi.advanceTimersByTimeAsync(lastDelay * 2);
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 2);

	// Becoming visible tries again and resets on success.
	t.setRun(() => Promise.resolve('synced'));
	t.setVisible(true);
	t.handlers?.onVisibility();
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 3);
	expect(t.phases.at(-1)).toBe('idle');
});

test('waits while offline and syncs again when back online', async () => {
	const t = setup({ online: false, status: makeStatus({ waiting: 1 }) });
	await t.scheduler.start();
	await flush();
	expect(t.engine.run).not.toHaveBeenCalled();
	expect(t.phases.at(-1)).toBe('offline');

	t.handlers?.onSaved();
	await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS + 60_000);
	await flush();
	expect(t.engine.run).not.toHaveBeenCalled();
	expect(t.phases.at(-1)).toBe('offline');

	t.setOnline(true);
	t.handlers?.onOnline();
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(1);
	expect(t.phases.at(-1)).toBe('idle');

	// A weak signal: the phone thinks it is online, so no `online` event will ever come.
	t.setRun(() => Promise.resolve('offline'));
	t.handlers?.onSaved();
	await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(2);
	expect(t.phases.at(-1)).toBe('offline');
	t.setRun(() => Promise.resolve('synced'));
	await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(3);
	expect(t.phases.at(-1)).toBe('idle');
});

test('two status reads at once both get an answer', async () => {
	const t = setup();
	const [first, second] = await Promise.all([t.scheduler.refresh(), t.scheduler.refresh()]);
	expect(first).not.toBeNull();
	expect(second).not.toBeNull();
	expect(t.statuses).toHaveLength(1);
});

test('runs immediately when hidden with pending changes', async () => {
	const t = setup({ status: makeStatus({ waiting: 0 }) });
	await t.scheduler.start();
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(1);

	t.setStatus(makeStatus({ waiting: 1 }));
	t.handlers?.onSaved();
	expect(t.engine.run).toHaveBeenCalledTimes(1);

	t.setVisible(false);
	t.handlers?.onVisibility();
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(2);
});

test('stops and removes listeners and timers on sign-out and ended session', async () => {
	const t = setup();
	t.setRun(() => Promise.resolve('failed'));
	await t.scheduler.start();
	await flush();
	expect(t.attached).toBe(1);
	expect(t.detached).toBe(0);

	t.scheduler.stop();
	expect(t.detached).toBe(1);
	expect(t.phases.at(-1)).toBe('idle');
	await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[3] * 2);
	expect(t.engine.run).toHaveBeenCalledTimes(1);

	// Ended session from run() stops scheduling and notifies callback.
	t.setRun(() => Promise.resolve('ended'));
	await t.scheduler.start();
	await flush();
	expect(t.attached).toBe(2);
	expect(t.detached).toBe(2);
	expect(t.ended).toBe(1);
	expect(t.phases.at(-1)).toBe('idle');
});

test('ignores a stale in-flight run after stop and retries refused items on now()', async () => {
	const t = setup();
	const held = deferred<RunResult>();
	t.setRun(() => held.promise);
	await t.scheduler.start();
	await flush();
	expect(t.engine.run).toHaveBeenCalledTimes(1);

	t.scheduler.stop();
	held.resolve('failed');
	await flush();
	expect(t.phases.at(-1)).toBe('idle');
	await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] * 2);
	expect(t.engine.run).toHaveBeenCalledTimes(1);

	t.setRun(() => Promise.resolve('synced'));
	await t.scheduler.start();
	await flush();
	await t.scheduler.now();
	await flush();
	expect(t.engine.retryRefused).toHaveBeenCalledTimes(1);
	expect(t.engine.run).toHaveBeenCalledTimes(3);
});
