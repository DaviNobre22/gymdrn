import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type Rest = typeof import('./rest.svelte.ts')['rest'];

const START = Date.UTC(2026, 11, 28, 18);
const SECOND = 1000;

let page: EventTarget & { visibilityState: DocumentVisibilityState };
let kept: Map<string, string>;
let rest: Rest;

/** The app opened again: only what was saved is left. */
async function open(): Promise<void> {
	vi.resetModules();
	({ rest } = await import('./rest.svelte.ts'));
}

function show(state: DocumentVisibilityState): void {
	page.visibilityState = state;
	page.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(async () => {
	vi.useFakeTimers({ now: START });
	page = Object.assign(new EventTarget(), { visibilityState: 'visible' as const });
	kept = new Map();
	vi.stubGlobal('document', page);
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => kept.set(key, String(value)),
		removeItem: (key: string) => kept.delete(key),
	});
	await open();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

test('counts down from when the set was done', () => {
	expect(rest).toMatchObject({ active: false, left: 0, canRestart: false, over: false });
	rest.start('w', 'a', START - 400);
	expect(rest).toMatchObject({ active: true, left: 120, workoutId: 'w', canRestart: false });
	vi.setSystemTime(START + 30 * SECOND);
	expect(rest.left).toBe(90);
	expect(rest.fraction).toBeCloseTo(0.75, 1);
});

test('can be made shorter and longer, and to zero ends it with no alert', () => {
	const onEnd = vi.fn();
	const stop = rest.watch(onEnd);
	rest.start('w', 'a', START);
	rest.add(15);
	expect(rest.left).toBe(135);
	expect(rest.fraction).toBe(1);
	rest.add(-15);
	rest.add(-15);
	expect(rest.left).toBe(105);
	for (let tap = 0; tap < 7; tap++) rest.add(-15);
	expect(rest).toMatchObject({ active: false, left: 0, over: false, canRestart: true });
	expect(vi.getTimerCount()).toBe(0);
	vi.advanceTimersByTime(300 * SECOND);
	expect(onEnd).not.toHaveBeenCalled();
	rest.add(15);
	expect(rest.active).toBe(false);
	stop();
});

test('never goes over an hour', () => {
	rest.start('w', 'a', START);
	for (let tap = 0; tap < 500; tap++) rest.add(15);
	expect(rest.left).toBe(3600);
});

test('can be skipped and started again in full', () => {
	const onEnd = vi.fn();
	const stop = rest.watch(onEnd);
	rest.start('w', 'a', START);
	vi.advanceTimersByTime(50 * SECOND);
	rest.skip();
	expect(rest).toMatchObject({ active: false, left: 0, over: false, canRestart: true });
	vi.advanceTimersByTime(20 * SECOND);
	rest.restart();
	expect(rest).toMatchObject({ active: true, left: 120, canRestart: false, workoutId: 'w' });
	expect(onEnd).not.toHaveBeenCalled();
	stop();
});

test('alerts once when it ends in sight', () => {
	const onEnd = vi.fn();
	const stop = rest.watch(onEnd);
	rest.start('w', 'a', START);
	vi.advanceTimersByTime(119 * SECOND);
	expect(rest.left).toBe(1);
	expect(onEnd).not.toHaveBeenCalled();
	vi.advanceTimersByTime(SECOND);
	expect(onEnd).toHaveBeenCalledTimes(1);
	expect(rest).toMatchObject({ active: false, left: 0, over: true, canRestart: true });
	vi.advanceTimersByTime(60 * SECOND);
	expect(onEnd).toHaveBeenCalledTimes(1);
	expect(vi.getTimerCount()).toBe(0);
	rest.dismiss();
	expect(rest.over).toBe(false);
	stop();
});

test('a clock that wakes up late says nothing', () => {
	const onEnd = vi.fn();
	const stop = rest.watch(onEnd);
	rest.start('w', 'a', START);
	// The phone slept without hiding the page.
	vi.setSystemTime(START + 1800 * SECOND);
	vi.advanceTimersByTime(SECOND);
	expect(onEnd).not.toHaveBeenCalled();
	expect(rest).toMatchObject({ active: false, over: false, canRestart: true });
	stop();
});

test('a new rest puts the last alert away', () => {
	const stop = rest.watch(() => {});
	rest.start('w', 'a', START);
	vi.advanceTimersByTime(120 * SECOND);
	expect(rest.over).toBe(true);
	rest.start('w', 'b', Date.now());
	expect(rest).toMatchObject({ over: false, left: 120 });
	stop();
});

test('nothing runs while the page is hidden, and the time is right after', () => {
	const onEnd = vi.fn();
	const stop = rest.watch(onEnd);
	rest.start('w', 'a', START);
	expect(vi.getTimerCount()).toBe(1);
	show('hidden');
	expect(vi.getTimerCount()).toBe(0);
	// A set saved, or the rest changed, after the page was hidden does not start the clock.
	rest.add(15);
	expect(vi.getTimerCount()).toBe(0);
	vi.setSystemTime(START + 95 * SECOND);
	show('visible');
	expect(rest.left).toBe(40);
	expect(vi.getTimerCount()).toBe(1);
	vi.advanceTimersByTime(40 * SECOND);
	expect(onEnd).toHaveBeenCalledTimes(1);
	stop();
});

test('a rest that ended while hidden is over with no late alert', () => {
	const onEnd = vi.fn();
	const stop = rest.watch(onEnd);
	rest.start('w', 'a', START);
	show('hidden');
	vi.setSystemTime(START + 500 * SECOND);
	show('visible');
	vi.advanceTimersByTime(10 * SECOND);
	expect(onEnd).not.toHaveBeenCalled();
	expect(rest).toMatchObject({ active: false, left: 0, over: false, canRestart: true });
	stop();
});

test('nothing runs when nothing is watching, or with no rest', () => {
	const stop = rest.watch(() => {});
	expect(vi.getTimerCount()).toBe(0);
	rest.start('w', 'a', START);
	expect(vi.getTimerCount()).toBe(1);
	stop();
	expect(vi.getTimerCount()).toBe(0);
	show('hidden');
	show('visible');
	expect(vi.getTimerCount()).toBe(0);
	vi.setSystemTime(START + 60 * SECOND);
	expect(rest.left).toBe(60);
});

test('is right after the app was closed and opened again', async () => {
	rest.start('w', 'a', START);
	rest.add(15);
	vi.setSystemTime(START + 35 * SECOND);
	await open();
	expect(rest).toMatchObject({ active: true, left: 100, workoutId: 'w' });
	vi.setSystemTime(START + 200 * SECOND);
	await open();
	expect(rest).toMatchObject({ active: false, left: 0, over: false, canRestart: true });
});

test('takes in what another window did meanwhile', async () => {
	const stop = rest.watch(() => {});
	rest.start('w', 'a', START);
	show('hidden');
	const mine = rest;
	await open();
	rest.clear();
	show('visible');
	expect(mine).toMatchObject({ active: false, canRestart: false, workoutId: null });
	expect(vi.getTimerCount()).toBe(0);
	stop();
});

test('a phone clock set back never shows more than the whole rest', () => {
	rest.start('w', 'a', START);
	vi.setSystemTime(START - 3600 * SECOND);
	expect(rest.left).toBe(120);
	expect(rest.fraction).toBe(1);
});

test('unmarking the set that started it forgets it, another set does not', () => {
	rest.start('w', 'a', START);
	rest.unmark('b');
	expect(rest.active).toBe(true);
	rest.unmark('a');
	expect(rest).toMatchObject({ active: false, canRestart: false, workoutId: null });
	expect(kept.size).toBe(0);
});

test('the length of the next rests is remembered, and only a known one is taken', async () => {
	expect(rest.length).toBe(120);
	rest.start('w', 'a', START);
	rest.length = 180;
	// The one running is changed only by its own buttons.
	expect(rest.left).toBe(120);
	await open();
	expect(rest.length).toBe(180);
	rest.length = 7;
	expect(rest.length).toBe(180);
	rest.start('w', 'b', START);
	expect(rest.left).toBe(180);
	rest.length = 240;
	await open();
	expect(rest.length).toBe(240);
	rest.start('w', 'c', START);
	expect(rest.left).toBe(240);
});

test('something else saved under its name is ignored', async () => {
	const { REST_KEY, LENGTH_KEY } = await import('./rest.svelte.ts');
	for (const broken of ['', 'x', 'null', '[]', '7', '{}', '{"workoutId":"w","endsAt":"soon"}']) {
		kept.set(REST_KEY, broken);
		kept.set(LENGTH_KEY, broken);
		await open();
		expect(rest).toMatchObject({ active: false, left: 0, canRestart: false, length: 120 });
	}
});

test('works when nothing can be saved', async () => {
	vi.stubGlobal('localStorage', undefined);
	await open();
	const stop = rest.watch(() => {});
	rest.start('w', 'a', START);
	show('hidden');
	vi.setSystemTime(START + 20 * SECOND);
	show('visible');
	expect(rest.left).toBe(100);
	stop();
	rest.clear();
	expect(rest.active).toBe(false);
});
