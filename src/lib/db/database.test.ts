import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { newId, openDatabase } from './database';
import { MIGRATIONS, type Migration } from './migrations';
import {
	type CustomExercise,
	type Database,
	OPEN,
	type Routine,
	type Unstamped,
	type Workout,
	type WorkoutSet,
} from './types';

let name: string;
let db: Database;
let count = 0;

beforeEach(async () => {
	name = `test-${++count}`;
	db = await openDatabase(name);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
	db?.close();
});

const workout = (more: Partial<Workout> = {}): Unstamped<Workout> => ({
	id: newId(),
	name: 'Push A',
	startedAt: 1000,
	finishedAt: 2000,
	exerciseIds: ['bench'],
	...more,
});

const set = (workoutId: string, more: Partial<WorkoutSet> = {}): Unstamped<WorkoutSet> => ({
	id: newId(),
	workoutId,
	exerciseId: 'bench',
	order: 0,
	kind: 'weight',
	weight: 82.5,
	reps: 8,
	seconds: null,
	doneAt: 1500,
	...more,
});

const routine = (more: Partial<Routine> = {}): Unstamped<Routine> => ({
	id: newId(),
	name: 'Push A',
	order: 0,
	exercises: [
		{ exerciseId: 'bench', sets: [{ kind: 'weight', weight: 80, reps: 8, seconds: null }] },
	],
	...more,
});

const custom = (more: Partial<CustomExercise> = {}): Unstamped<CustomExercise> => ({
	id: newId(),
	name: 'Sled push',
	kind: 'time',
	equipment: null,
	primaryMuscles: ['quadriceps'],
	secondaryMuscles: [],
	notes: '',
	...more,
});

/** Reads a table directly, deleted records included. */
async function raw<T>(table: string): Promise<T[]> {
	const connection = await new Promise<IDBDatabase>((done, fail) => {
		const request = indexedDB.open(name);
		request.onsuccess = () => done(request.result);
		request.onerror = () => fail(request.error);
	});
	const rows = await new Promise<T[]>((done, fail) => {
		const request = connection.transaction(table).objectStore(table).getAll();
		request.onsuccess = () => done(request.result);
		request.onerror = () => fail(request.error);
	});
	connection.close();
	return rows;
}

test('ids are unique UUIDs', () => {
	const ids = new Set(Array.from({ length: 1000 }, newId));
	expect(ids.size).toBe(1000);
	for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
});

test('every table keeps its records after closing and opening again', async () => {
	const w = workout();
	const s = set(w.id);
	const r = routine();
	const c = custom();
	await db.save({ workouts: [w], sets: [s], routines: [r], customExercises: [c] });
	db.close();
	db = await openDatabase(name);
	expect(await db.get('workouts', w.id)).toMatchObject(w);
	expect(await db.get('sets', s.id)).toMatchObject(s);
	expect(await db.get('routines', r.id)).toMatchObject(r);
	expect(await db.get('customExercises', c.id)).toMatchObject(c);
});

test('every record gets a change time and no deletion', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: 5000 });
	const w = workout();
	await db.save({
		workouts: [w],
		sets: [set(w.id)],
		routines: [routine()],
		customExercises: [custom()],
	});
	for (const table of ['workouts', 'sets', 'routines', 'customExercises']) {
		expect(await raw(table)).toMatchObject([{ updatedAt: 5000, deletedAt: null }]);
	}
});

test('a change time always moves forward, even when the clock is set back', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: 5000 });
	const w = workout();
	await db.save({ workouts: [w] });
	vi.setSystemTime(1000);
	await db.save({ workouts: [{ ...w, name: 'Push B' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push B', updatedAt: 5001 });
	await db.save({}, { workouts: [w.id] });
	expect(await raw('workouts')).toMatchObject([{ updatedAt: 5002, deletedAt: 5002 }]);
});

test('stamps passed in by mistake are ignored', async () => {
	const w = workout();
	await db.save({ workouts: [{ ...w, updatedAt: 1, deletedAt: 1 } as Unstamped<Workout>] });
	expect((await db.get('workouts', w.id))?.updatedAt).toBeGreaterThan(1);
});

test('a removed record is kept, marked and no longer returned', async () => {
	const r = routine();
	const c = custom();
	await db.save({ routines: [r], customExercises: [c] });
	await db.save({}, { routines: [r.id], customExercises: [c.id] });
	expect(await db.get('routines', r.id)).toBeUndefined();
	expect(await db.list('routines')).toEqual([]);
	expect(await db.list('customExercises')).toEqual([]);
	const [kept] = await raw<Routine>('routines');
	expect(kept).toMatchObject(r);
	expect(kept?.deletedAt).toBe(kept?.updatedAt);
	expect(kept?.deletedAt).toBeGreaterThan(0);
});

test('removing a workout removes its sets and no others', async () => {
	const [a, b] = [workout(), workout()];
	await db.save({ workouts: [a, b], sets: [set(a.id), set(a.id, { order: 1 }), set(b.id)] });
	await db.save({}, { workouts: [a.id] });
	expect(await db.setsOf(a.id)).toEqual([]);
	expect(await db.setsOf(b.id)).toHaveLength(1);
	expect((await raw<WorkoutSet>('sets')).filter((s) => s.deletedAt !== null)).toHaveLength(2);
});

test('removing twice, or something missing, changes nothing', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	await db.save({}, { workouts: [w.id] });
	const before = await raw('workouts');
	await db.save({}, { workouts: [w.id, 'missing'] });
	expect(await raw('workouts')).toEqual(before);
});

test('saving a removed record brings it back', async () => {
	const r = routine();
	await db.save({ routines: [r] });
	await db.save({}, { routines: [r.id] });
	await db.save({ routines: [r] });
	expect(await db.get('routines', r.id)).toMatchObject({ ...r, deletedAt: null });
});

test('puts and removals happen together', async () => {
	const w = workout({ exerciseIds: ['bench', 'dip'] });
	const s = set(w.id, { exerciseId: 'dip' });
	await db.save({ workouts: [w], sets: [s] });
	await db.save({ workouts: [{ ...w, exerciseIds: ['bench'] }] }, { sets: [s.id] });
	expect((await db.get('workouts', w.id))?.exerciseIds).toEqual(['bench']);
	expect(await db.setsOf(w.id)).toEqual([]);
});

test('putting and removing the same record is refused and writes nothing', async () => {
	const w = workout();
	await expect(db.save({ workouts: [w] }, { workouts: [w.id] })).rejects.toThrow();
	expect(await raw('workouts')).toEqual([]);
});

test('a write with one bad record rejects and leaves nothing behind', async () => {
	const w = workout();
	// Not a valid key: the put throws after the workout was already written.
	const bad = { ...set(w.id), id: null as unknown as string };
	await expect(db.save({ workouts: [w], sets: [set(w.id), bad] })).rejects.toThrow();
	expect(await raw('workouts')).toEqual([]);
	expect(await raw('sets')).toEqual([]);
	// And the database still works.
	await db.save({ workouts: [w] });
	expect(await db.get('workouts', w.id)).toMatchObject(w);
});

test('a write the phone aborts, such as when it is full, rejects with the reason', async () => {
	const w = workout();
	const put = IDBObjectStore.prototype.put;
	vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args
	) {
		if (this.name === 'sets') throw new DOMException('full', 'QuotaExceededError');
		return put.apply(this, args);
	});
	await expect(db.save({ workouts: [w], sets: [set(w.id)] })).rejects.toMatchObject({
		name: 'QuotaExceededError',
	});
	vi.restoreAllMocks();
	expect(await raw('workouts')).toEqual([]);
});

test('a write that fails after its last record was accepted is not reported as saved', async () => {
	const w = workout();
	const put = IDBObjectStore.prototype.put;
	vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args
	) {
		const request = put.apply(this, args);
		request.addEventListener('success', () => this.transaction.abort());
		return request;
	});
	await expect(db.save({ workouts: [w] })).rejects.toThrow();
	vi.restoreAllMocks();
	expect(await raw('workouts')).toEqual([]);
});

test('says the phone is full even when it stops the write halfway', async () => {
	const get = IDBObjectStore.prototype.get;
	vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
		this: IDBObjectStore,
		...args
	) {
		const request = get.apply(this, args);
		Object.defineProperty(this.transaction, 'error', {
			value: new DOMException('full', 'QuotaExceededError'),
		});
		queueMicrotask(() => this.transaction.abort());
		return request;
	});
	await expect(db.save({ workouts: [workout()] })).rejects.toMatchObject({
		name: 'QuotaExceededError',
	});
});

test('saves what it was given, even if the caller changes it right after', async () => {
	const w = workout();
	const [kept, gone] = [routine(), routine()];
	await db.save({ routines: [gone] });
	const put = { workouts: [w], routines: [kept] };
	const remove = { routines: [gone.id] };
	const saving = db.save(put, remove);
	w.name = 'changed';
	w.exerciseIds.push('changed');
	put.routines.length = 0;
	remove.routines.length = 0;
	await saving;
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push A', exerciseIds: ['bench'] });
	expect((await db.list('routines')).map((r) => r.id)).toEqual([kept.id]);
});

test('writes ask the phone to flush to disk', async () => {
	const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
	await db.save({ workouts: [workout()] });
	const writes = spy.mock.calls.filter(([, mode]) => mode === 'readwrite');
	expect(writes).toHaveLength(1);
	expect(writes[0]?.[2]).toMatchObject({ durability: 'strict' });
});

test('finds the open workout, the last one started if there are several', async () => {
	expect(await db.openWorkout()).toBeUndefined();
	const old = workout({ startedAt: 100, finishedAt: OPEN });
	const last = workout({ startedAt: 300, finishedAt: OPEN });
	const gone = workout({ startedAt: 400, finishedAt: OPEN });
	await db.save({ workouts: [last, old, gone, workout()] });
	await db.save({}, { workouts: [gone.id] });
	expect((await db.openWorkout())?.id).toBe(last.id);
	await db.save({
		workouts: [
			{ ...last, finishedAt: 500 },
			{ ...old, finishedAt: 500 },
		],
	});
	expect(await db.openWorkout()).toBeUndefined();
});

test('returns sets, routines and custom exercises in order', async () => {
	const w = workout();
	await db.save({
		sets: [2, 0, 1].map((order) => set(w.id, { order, doneAt: order === 1 ? null : 1500 })),
		routines: [2, 0, 1].map((order) => routine({ order })),
		customExercises: ['b', 'c', 'a'].map((name) => custom({ name })),
	});
	expect((await db.setsOf(w.id)).map((s) => s.order)).toEqual([0, 1, 2]);
	expect((await db.list('routines')).map((r) => r.order)).toEqual([0, 1, 2]);
	expect((await db.list('customExercises')).map((c) => c.name)).toEqual(['a', 'b', 'c']);
});

test('a set can not go into a removed workout, unless the same write brings it back', async () => {
	const w = workout();
	const s = set(w.id);
	await db.save({ workouts: [w], sets: [s] });
	await db.save({}, { workouts: [w.id] });
	const before = await raw('sets');
	await expect(db.save({ sets: [s] })).rejects.toThrow();
	await expect(db.save({ sets: [set(w.id)], routines: [routine()] })).rejects.toThrow();
	expect(await raw('sets')).toEqual(before);
	expect(await raw('routines')).toEqual([]);

	await db.save({ workouts: [w], sets: [s] });
	expect(await db.get('workouts', w.id)).toMatchObject(w);
	expect((await db.setsOf(w.id)).map(({ id }) => id)).toEqual([s.id]);
});

test('saving a set and removing its workout together is refused and writes nothing', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	await expect(db.save({ sets: [set(w.id)] }, { workouts: [w.id] })).rejects.toThrow();
	expect(await db.get('workouts', w.id)).toMatchObject(w);
	expect(await raw('sets')).toEqual([]);
});

test('numbers that are not finite are refused and nothing is written', async () => {
	const w = workout();
	for (const wrong of [Number.NaN, Number.POSITIVE_INFINITY]) {
		for (const field of ['weight', 'reps', 'seconds', 'order', 'doneAt'] as const) {
			const save = db.save({ workouts: [w], sets: [set(w.id, { [field]: wrong })] });
			await expect(save, `${field} ${wrong}`).rejects.toThrow();
		}
		for (const field of ['startedAt', 'finishedAt'] as const) {
			await expect(db.save({ workouts: [{ ...w, [field]: wrong }] }), field).rejects.toThrow();
		}
	}
	expect(await raw('workouts')).toEqual([]);
	expect(await raw('sets')).toEqual([]);
});

test('"last time" is the last finished workout with a done set of the exercise', async () => {
	expect(await db.lastSets('bench')).toEqual([]);
	const [older, last, noneDone, removed, open] = [
		workout({ startedAt: 100, finishedAt: 199 }),
		workout({ startedAt: 200, finishedAt: 299 }),
		workout({ startedAt: 300, finishedAt: 399 }),
		workout({ startedAt: 400, finishedAt: 499 }),
		workout({ startedAt: 500, finishedAt: OPEN }),
	];
	const [first, second, unset] = [
		// Done in the other order: they still come back by position.
		set(last.id, { order: 0, doneAt: 250, weight: 90 }),
		set(last.id, { order: 1, doneAt: 240, weight: 85 }),
		set(last.id, { order: 2, doneAt: 260, weight: 1 }),
	];
	await db.save({
		workouts: [older, last, noneDone, removed, open],
		sets: [
			set(older.id, { doneAt: 150, weight: 80 }),
			first,
			second,
			unset,
			set(last.id, { order: 3, doneAt: null }),
			set(last.id, { exerciseId: 'bench-2', doneAt: 270 }),
			set(noneDone.id, { doneAt: null }),
			set(noneDone.id, { exerciseId: 'squat', doneAt: 350 }),
			set(removed.id, { doneAt: 450 }),
			set(open.id, { doneAt: 550 }),
			set(open.id, { order: 1, doneAt: 551 }),
		],
	});
	await db.save({}, { workouts: [removed.id], sets: [unset.id] });
	expect((await db.lastSets('bench')).map(({ id }) => id)).toEqual([first.id, second.id]);
	expect(await db.lastSets('benc')).toEqual([]);
	expect((await db.lastSets('squat')).map(({ workoutId }) => workoutId)).toEqual([noneDone.id]);
});

test('indexes done sets by exercise and time, for "last time" and records', async () => {
	const w = workout();
	await db.save({
		sets: [set(w.id, { doneAt: 20 }), set(w.id, { doneAt: 10 }), set(w.id, { doneAt: null })],
	});
	const connection = await new Promise<IDBDatabase>((done) => {
		const request = indexedDB.open(name);
		request.onsuccess = () => done(request.result);
	});
	const rows = await new Promise<WorkoutSet[]>((done) => {
		const index = connection.transaction('sets').objectStore('sets').index('byExercise');
		const request = index.getAll(IDBKeyRange.bound(['bench'], ['bench', []]));
		request.onsuccess = () => done(request.result);
	});
	connection.close();
	expect(rows.map((s) => s.doneAt)).toEqual([10, 20]);
});

test('upgrades to a new version without losing data', async () => {
	const w = workout();
	const s = set(w.id);
	await db.save({ workouts: [w], sets: [s], routines: [routine()], customExercises: [custom()] });
	const before = await Promise.all(['workouts', 'sets', 'routines', 'customExercises'].map(raw));
	db.close();

	const steps: number[] = [];
	const addTable: Migration = (upgrade) => {
		steps.push(1);
		upgrade.createObjectStore('extra');
	};
	const changeRecords: Migration = async (_, tx) => {
		steps.push(2);
		for (const row of await tx.objectStore('sets').getAll()) {
			await tx.objectStore('sets').put({ ...row, rpe: null });
		}
		await tx.objectStore('extra').put('kept', 'key');
	};
	db = await openDatabase(name, [...MIGRATIONS, addTable, changeRecords]);
	expect(steps).toEqual([1, 2]);
	const after = await Promise.all(['workouts', 'sets', 'routines', 'customExercises'].map(raw));
	expect(after).toEqual([
		before[0],
		before[1]?.map((row) => ({ ...(row as object), rpe: null })),
		before[2],
		before[3],
	]);
	expect(await raw('extra')).toEqual(['kept']);
});

test('a failed upgrade reports the error and leaves the old data as it was', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	db.close();
	const broken: Migration = async (upgrade, tx) => {
		upgrade.createObjectStore('extra');
		await tx.objectStore('workouts').clear();
		throw new Error('broken upgrade');
	};
	await expect(openDatabase(name, [...MIGRATIONS, broken])).rejects.toThrow('broken upgrade');
	db = await openDatabase(name);
	expect(await db.get('workouts', w.id)).toMatchObject(w);
});

test('lets another tab upgrade, and then refuses to touch the newer database', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	const newer = [
		...MIGRATIONS,
		((upgrade) => void upgrade.createObjectStore('extra')) as Migration,
	];
	const other = await openDatabase(name, newer);
	expect(await other.get('workouts', w.id)).toMatchObject(w);
	other.close();
	await expect(db.save({ workouts: [w] })).rejects.toMatchObject({ name: 'VersionError' });
});

test('opens a new connection when the phone dropped the old one', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	const real = IDBDatabase.prototype.transaction;
	let dropped = 0;
	vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
		this: IDBDatabase,
		...args
	) {
		if (dropped++ === 0) throw new DOMException('closing', 'InvalidStateError');
		return real.apply(this, args);
	});
	await db.save({ workouts: [{ ...w, name: 'Push B' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push B' });
});

test('reads and writes work again after the connection really closed', async () => {
	const w = workout();
	const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
	await db.save({ workouts: [w] });
	(spy.mock.contexts[0] as IDBDatabase).close();
	expect(await db.get('workouts', w.id)).toMatchObject(w);
	(spy.mock.contexts.at(-1) as IDBDatabase).close();
	await db.save({ workouts: [{ ...w, name: 'Push B' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push B' });
});

// iOS can report a lost connection only through requests that fail.
test('a request that fails with a lost connection makes the next call reconnect', async () => {
	const w = workout();
	const opened = vi.spyOn(indexedDB, 'open');
	const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
		throw new DOMException('Connection to Indexed Database server lost', 'UnknownError');
	});
	await expect(db.save({ workouts: [w] })).rejects.toMatchObject({ name: 'UnknownError' });
	put.mockRestore();
	const get = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => {
		throw new DOMException('Connection to Indexed Database server lost', 'UnknownError');
	});
	await expect(db.get('workouts', w.id)).rejects.toMatchObject({ name: 'UnknownError' });
	get.mockRestore();
	await db.save({ workouts: [w] });
	expect(await db.get('workouts', w.id)).toMatchObject(w);
	expect(opened).toHaveBeenCalledTimes(2);
});

test('after close, calls are refused', async () => {
	db.close();
	await expect(db.save({ workouts: [workout()] })).rejects.toThrow();
	await expect(db.openWorkout()).rejects.toThrow();
});

test('a write based on an open workout as it was seen says its new time', async () => {
	const open = workout({ finishedAt: OPEN });
	await db.save({ workouts: [open] });
	const seen = await db.openWorkout();
	if (!seen) throw new Error('No open workout');
	// Also when only its sets change, so that another copy of the app can tell.
	const next = await db.save({ sets: [set(open.id)] }, {}, seen);
	expect(next).toBeGreaterThan(seen.updatedAt);
	expect(await db.openWorkout()).toEqual({ ...seen, updatedAt: next });
});

test('a write based on a workout that changed since is refused whole', async () => {
	const open = workout({ finishedAt: OPEN });
	await db.save({ workouts: [open] });
	const seen = await db.openWorkout();
	if (!seen) throw new Error('No open workout');
	await db.save({ workouts: [{ ...open, finishedAt: 5000 }] }, {}, seen);
	const stale = { name: 'StaleError' };
	await expect(db.save({ workouts: [open] }, {}, seen)).rejects.toMatchObject(stale);
	await expect(db.save({ sets: [set(open.id)] }, {}, seen)).rejects.toMatchObject(stale);
	await expect(db.save({}, { workouts: [open.id] }, seen)).rejects.toMatchObject(stale);
	expect(await db.get('workouts', open.id)).toMatchObject({ finishedAt: 5000, deletedAt: null });
	expect(await db.setsOf(open.id)).toEqual([]);
});

test('finished workouts are listed last finished first, without open or deleted ones', async () => {
	const [old, recent, open, gone] = [
		workout({ startedAt: 9000, finishedAt: 10_000 }),
		workout({ startedAt: 8000, finishedAt: 20_000 }),
		workout({ startedAt: 30_000, finishedAt: OPEN }),
		workout({ finishedAt: 40_000 }),
	];
	await db.save({ workouts: [recent, open, old, gone] });
	await db.save({}, { workouts: [gone.id] });
	expect((await db.finishedWorkouts()).map(({ id }) => id)).toEqual([recent.id, old.id]);
});

test('done sets are only those of one exercise, oldest first, the open workout included', async () => {
	const [past, open, gone] = [
		workout(),
		workout({ finishedAt: OPEN }),
		workout({ finishedAt: 3000 }),
	];
	const [second, first, now, undone, removed, other, lost] = [
		set(past.id, { doneAt: 1600 }),
		set(past.id, { doneAt: 1500 }),
		set(open.id, { doneAt: 9000 }),
		set(open.id, { doneAt: null }),
		set(past.id, { doneAt: 1700 }),
		set(past.id, { exerciseId: 'bench press', doneAt: 1800 }),
		set(gone.id, { doneAt: 2500 }),
	];
	await db.save({
		workouts: [past, open, gone],
		sets: [now, undone, removed, second, other, lost, first],
	});
	await db.save({}, { sets: [removed.id], workouts: [gone.id] });
	expect((await db.doneSets('bench')).map(({ id }) => id)).toEqual([first.id, second.id, now.id]);
	expect(await db.doneSets('squat')).toEqual([]);
	// A corrected set keeps its place, and one marked not done leaves.
	await db.save({ sets: [{ ...first, weight: 60 }] });
	await db.save({ sets: [{ ...second, doneAt: null }] });
	expect((await db.doneSets('bench')).map(({ weight }) => weight)).toEqual([60, 82.5]);
});

type Waiting = { kind: string; id: string };
const waiting = async () =>
	(await raw<Waiting>('outbox')).map(({ kind, id }) => `${kind} ${id}`).sort();

test('every change puts its document in the outbox, in the same write', async () => {
	const w = workout();
	const [s, r, c] = [set(w.id), routine(), custom()];
	await db.save({ workouts: [w] });
	expect(await waiting()).toEqual([`workouts ${w.id}`]);
	await db.save({ routines: [r], customExercises: [c] });
	const all = [`customExercises ${c.id}`, `routines ${r.id}`, `workouts ${w.id}`];
	expect(await waiting()).toEqual(all);
	const before = await raw('outbox');
	// Of the same workout, so there is nothing more to send, but it is told apart from before.
	await db.save({ sets: [s] });
	await db.save({}, { routines: [r.id], customExercises: [c.id] });
	expect(await waiting()).toEqual(all);
	const after = await raw('outbox');
	for (const [index, entry] of after.entries()) expect(entry).not.toEqual(before[index]);
	await db.save({}, { sets: [s.id] });
	expect(await raw('outbox')).not.toEqual(after);
});

test('a write that fails leaves the outbox as it was', async () => {
	const w = workout();
	const bad = { ...set(w.id), id: null as unknown as string };
	await expect(db.save({ workouts: [w], sets: [bad] })).rejects.toThrow();
	expect(await waiting()).toEqual([]);
});

test('sets removed with their workout remember when they were last changed', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: 5000 });
	const w = workout();
	const [alone, kept] = [set(w.id), set(w.id)];
	await db.save({ workouts: [w], sets: [alone, kept] });
	vi.setSystemTime(6000);
	await db.save({}, { sets: [alone.id] });
	vi.setSystemTime(7000);
	await db.save({}, { workouts: [w.id] });
	const rows = await raw<WorkoutSet & { withWorkout?: true }>('sets');
	const [first, second] = [alone, kept].map(({ id }) => rows.find((row) => row.id === id));
	expect(first).toMatchObject({ updatedAt: 6000, deletedAt: 6000 });
	expect(first).not.toHaveProperty('withWorkout');
	expect(second).toMatchObject({ updatedAt: 5000, withWorkout: true });
	expect(second?.deletedAt).not.toBeNull();
	// They come back with it, except the one removed by itself.
	await db.save({ workouts: [w] });
	expect((await db.setsOf(w.id)).map(({ id }) => id)).toEqual([kept.id]);
	expect(await db.get('sets', kept.id)).not.toHaveProperty('withWorkout');
});

test('the upgrade to sync keeps everything and puts it all in the outbox', async () => {
	db.close();
	name = `old-${name}`;
	const stamps = { updatedAt: 5000, deletedAt: null };
	const w = { ...workout(), ...stamps };
	const gone = { ...workout(), updatedAt: 6000, deletedAt: 6000 };
	const open = { ...workout({ finishedAt: OPEN }), ...stamps };
	const old = {
		workouts: [w, gone, open],
		sets: [w, gone, open].map(({ id }) => ({ ...set(id), ...stamps })),
		routines: [{ ...routine(), ...stamps }],
		customExercises: [{ ...custom(), ...stamps }],
	};
	const connection = await openDB(name, 1, {
		upgrade: (upgrade, _old, _new, tx) =>
			void MIGRATIONS[0]?.(
				upgrade as Parameters<Migration>[0],
				tx as unknown as Parameters<Migration>[1],
			),
	});
	for (const [table, rows] of Object.entries(old)) {
		for (const row of rows) await connection.put(table, row);
	}
	connection.close();

	db = await openDatabase(name);
	const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
	for (const [table, rows] of Object.entries(old)) {
		expect(await raw(table), table).toEqual([...rows].sort(byId));
	}
	expect(await waiting()).toEqual(
		[
			...old.workouts.map(({ id }) => `workouts ${id}`),
			...old.routines.map(({ id }) => `routines ${id}`),
			...old.customExercises.map(({ id }) => `customExercises ${id}`),
		].sort(),
	);
});

const TABLES = ['workouts', 'sets', 'routines', 'customExercises', 'outbox'];
const allRows = () => Promise.all(TABLES.map(raw));

/** Makes the phone refuse every write to `table` with `error`, once `after` of them went through. */
function failPuts(table: string, error = 'QuotaExceededError', after = 0) {
	const put = IDBObjectStore.prototype.put;
	let puts = 0;
	return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args
	) {
		if (this.name === table && ++puts > after) throw new DOMException('failed', error);
		return put.apply(this, args);
	});
}

test('nothing is saved, and nobody is told it was, when any table refuses its write', async () => {
	const w = workout();
	const saved = vi.fn();
	db.onSaved = saved;
	for (const table of TABLES) {
		const spy = failPuts(table);
		const save = db.save({
			workouts: [w],
			sets: [set(w.id)],
			routines: [routine()],
			customExercises: [custom()],
		});
		await expect(save, table).rejects.toMatchObject({ name: 'QuotaExceededError' });
		spy.mockRestore();
		expect(await allRows(), table).toEqual([[], [], [], [], []]);
	}
	expect(saved).not.toHaveBeenCalled();
});

test('a save the phone undoes after taking every record is not reported as saved', async () => {
	const w = workout();
	const saved = vi.fn();
	db.onSaved = saved;
	const put = IDBObjectStore.prototype.put;
	vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args
	) {
		const request = put.apply(this, args);
		// The outbox is written last.
		if (this.name === 'outbox') {
			request.addEventListener('success', () => this.transaction.abort());
		}
		return request;
	});
	await expect(db.save({ workouts: [w] })).rejects.toThrow();
	vi.restoreAllMocks();
	expect(await allRows()).toEqual([[], [], [], [], []]);
	expect(saved).not.toHaveBeenCalled();
});

test('a removal that fails halfway removes nothing', async () => {
	const w = workout();
	const [r, c] = [routine(), custom()];
	await db.save({
		workouts: [w],
		sets: [set(w.id), set(w.id)],
		routines: [r],
		customExercises: [c],
	});
	const before = await allRows();
	// `sets` fails on the second of the sets that go with the workout.
	for (const [table, after] of TABLES.map((name) => [name, name === 'sets' ? 1 : 0] as const)) {
		const spy = failPuts(table, 'QuotaExceededError', after);
		const save = db.save({}, { workouts: [w.id], routines: [r.id], customExercises: [c.id] });
		await expect(save, table).rejects.toMatchObject({ name: 'QuotaExceededError' });
		spy.mockRestore();
		expect(await allRows(), table).toEqual(before);
	}
});

test('a workout that fails to come back with its sets stays removed', async () => {
	const w = workout();
	await db.save({ workouts: [w], sets: [set(w.id), set(w.id)] });
	await db.save({}, { workouts: [w.id] });
	const before = await allRows();
	failPuts('sets', 'QuotaExceededError', 1);
	await expect(db.save({ workouts: [w] })).rejects.toMatchObject({ name: 'QuotaExceededError' });
	vi.restoreAllMocks();
	expect(await allRows()).toEqual(before);
	await db.save({ workouts: [w] });
	expect(await db.setsOf(w.id)).toHaveLength(2);
});

test('a write that only moves the time of the workout it saw fails whole too', async () => {
	const open = workout({ finishedAt: OPEN });
	await db.save({ workouts: [open] });
	const seen = await db.openWorkout();
	if (!seen) throw new Error('No open workout');
	const before = await allRows();
	failPuts('workouts');
	await expect(db.save({ sets: [set(open.id)] }, {}, seen)).rejects.toMatchObject({
		name: 'QuotaExceededError',
	});
	vi.restoreAllMocks();
	expect(await allRows()).toEqual(before);
});

test('a write based on a workout or routine that is gone or came anew is refused whole', async () => {
	const open = workout({ finishedAt: OPEN });
	const r = routine();
	const stale = { name: 'StaleError' };
	const nothing = { id: 'nobody', updatedAt: 1 };
	await expect(db.save({ routines: [r] }, {}, nothing)).rejects.toMatchObject(stale);

	await db.save({ workouts: [open], routines: [r] });
	const seen = await db.openWorkout();
	const plan = await db.get('routines', r.id);
	if (!seen || !plan) throw new Error('Not saved');
	// Sync can bring a change that has the same time.
	for (const wrong of [{ received: 1 }, { updatedAt: seen.updatedAt - 1 }]) {
		const save = db.save({ sets: [set(open.id)] }, {}, { ...seen, ...wrong });
		await expect(save).rejects.toMatchObject(stale);
	}
	await db.save({}, { workouts: [open.id], routines: [r.id] });
	const before = await allRows();
	const [gone] = await raw<Workout>('workouts');
	const [goneRoutine] = await raw<Routine>('routines');
	if (!gone || !goneRoutine) throw new Error('Not kept');
	await expect(db.save({ workouts: [open] }, {}, gone)).rejects.toMatchObject(stale);
	await expect(
		db.save({ routines: [r] }, {}, { ...goneRoutine, table: 'routines' }),
	).rejects.toMatchObject(stale);
	expect(await allRows()).toEqual(before);
});

test('a write based on a workout says the time it gave it, also when it writes or removes it', async () => {
	const open = workout({ finishedAt: OPEN });
	await db.save({ workouts: [open] });
	const first = await db.openWorkout();
	if (!first) throw new Error('No open workout');
	const second = await db.save({ workouts: [{ ...open, name: 'Push B' }] }, {}, first);
	const then = await db.openWorkout();
	expect(then).toMatchObject({ name: 'Push B', updatedAt: second });
	if (!then) throw new Error('No open workout');
	const third = await db.save({}, { workouts: [open.id] }, then);
	expect(await raw('workouts')).toMatchObject([{ updatedAt: third, deletedAt: third }]);
});

test('a write based on a routine keeps its place in the list and moves nothing else', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: 5000 });
	const r = routine({ order: 1 });
	await db.save({ routines: [r] });
	const seen = await db.get('routines', r.id);
	if (!seen) throw new Error('No routine');
	vi.setSystemTime(6000);
	const edited = { ...r, name: 'Pull', order: 9 };
	await db.save({ routines: [edited] }, {}, { ...seen, table: 'routines' });
	expect(await db.get('routines', r.id)).toMatchObject({
		name: 'Pull',
		order: 1,
		orderedAt: 5000,
		updatedAt: 6000,
	});
	vi.setSystemTime(7000);
	await db.save({ routines: [{ ...edited, order: 2 }] });
	expect(await db.get('routines', r.id)).toMatchObject({ order: 2, orderedAt: 7000 });
});

test('only a new name moves the time of the name', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: 5000 });
	const w = workout();
	await db.save({ workouts: [w] });
	vi.setSystemTime(6000);
	await db.save({ workouts: [{ ...w, startedAt: 1100 }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ namedAt: 5000, updatedAt: 6000 });
	vi.setSystemTime(7000);
	await db.save({ workouts: [{ ...w, name: 'Push B' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ namedAt: 7000, updatedAt: 7000 });
});

test('edits and removals keep what sync and older versions of the app left', async () => {
	const [w, old] = [workout(), workout()];
	const agent = {
		name: 'Coach',
		times: [5000],
		mine: { name: 'Push A', exercises: [], updatedAt: 4000, deleted: false },
	};
	const r = routine({ agent });
	await db.save({ workouts: [w, old], routines: [r] });
	await db.transact(['workouts'], 'readwrite', undefined, async (tx, done) => {
		const store = tx.objectStore('workouts');
		await store.put({ ...w, updatedAt: 5000, deletedAt: null, received: 3 });
		await store.put({ ...old, updatedAt: 5000, deletedAt: null });
		await done;
	});
	await db.save({ workouts: [{ ...w, name: 'Push B' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push B', received: 3 });
	await db.save({}, { workouts: [old.id], routines: [r.id] });
	const removed = (await raw<Workout>('workouts')).find(({ id }) => id === old.id);
	expect(removed).toMatchObject({ namedAt: 5000 });
	expect(removed?.deletedAt).toBeGreaterThan(5000);
	expect((await raw<Routine>('routines'))[0]).not.toHaveProperty('agent');
});

test('a set removed in the same write as its workout does not come back with it', async () => {
	const w = workout();
	const [alone, kept] = [set(w.id), set(w.id)];
	await db.save({ workouts: [w], sets: [alone, kept] });
	await db.save({}, { workouts: [w.id], sets: [alone.id] });
	await db.save({ workouts: [w] });
	expect((await db.setsOf(w.id)).map(({ id }) => id)).toEqual([kept.id]);
});

test('a workout that comes back takes the sets as they are in the same write', async () => {
	const w = workout();
	const [edited, dropped, kept] = [set(w.id), set(w.id), set(w.id)];
	await db.save({ workouts: [w], sets: [edited, dropped, kept] });
	await db.save({}, { workouts: [w.id] });
	await db.save({ workouts: [w], sets: [{ ...edited, reps: 12 }] }, { sets: [dropped.id] });
	const reps = new Map((await db.setsOf(w.id)).map((row) => [row.id, row.reps]));
	expect(reps).toEqual(
		new Map([
			[edited.id, 12],
			[kept.id, 8],
		]),
	);
});

test('the same record twice in one write keeps the last, with a later time', async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: 5000 });
	const w = workout();
	await db.save({ workouts: [w, { ...w, name: 'Push B' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push B', updatedAt: 5001 });
});

test('a phone that keeps refusing its connection fails the call, and the next one works', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	const real = IDBDatabase.prototype.transaction;
	for (const [first, then] of [
		['InvalidStateError', 'InvalidStateError'],
		['InvalidStateError', 'UnknownError'],
		['UnknownError', undefined],
		['NotFoundError', undefined],
	]) {
		const errors = [first, then];
		const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
			this: IDBDatabase,
			...args
		) {
			const error = errors.shift();
			if (error) throw new DOMException('closing', error);
			return real.apply(this, args);
		});
		await expect(db.save({ workouts: [{ ...w, name: 'Push B' }] })).rejects.toMatchObject({
			name: then ?? first,
		});
		spy.mockRestore();
		expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push A' });
	}
	await db.save({ workouts: [{ ...w, name: 'Push C' }] });
	expect(await db.get('workouts', w.id)).toMatchObject({ name: 'Push C' });
});

test('a lost connection is replaced by a new one, and any other failure keeps it', async () => {
	const w = workout();
	await db.save({ workouts: [w] });
	const opened = vi.spyOn(indexedDB, 'open');
	const fail = (...errors: string[]) => {
		const real = IDBDatabase.prototype.transaction;
		const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
			this: IDBDatabase,
			...args
		) {
			const error = errors.shift();
			if (error) throw new DOMException('lost', error);
			return real.apply(this, args);
		});
		return expect(db.get('workouts', w.id))
			.rejects.toThrow('lost')
			.then(() => spy.mockRestore());
	};
	await fail('NotFoundError');
	await db.get('workouts', w.id);
	expect(opened).toHaveBeenCalledTimes(0);
	await fail('UnknownError');
	await db.get('workouts', w.id);
	expect(opened).toHaveBeenCalledTimes(1);
	// Once for the second try, and once more because that one was lost too.
	await fail('InvalidStateError', 'UnknownError');
	await db.get('workouts', w.id);
	expect(opened).toHaveBeenCalledTimes(3);
});

test('closing while it connects again leaves no connection behind', async () => {
	const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
	await db.openWorkout();
	(spy.mock.contexts[0] as IDBDatabase).close();
	const { open } = indexedDB;
	const reopen = vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
		const request = open.apply(indexedDB, args);
		db.close();
		return request;
	});
	await expect(db.openWorkout()).rejects.toThrow('Database is closed');
	expect(reopen).toHaveBeenCalledTimes(1);
	// A connection left open would block this.
	await new Promise<void>((done, fail) => {
		const request = indexedDB.deleteDatabase(name);
		request.onsuccess = () => done();
		request.onblocked = () => fail(new Error('Still open'));
	});
});

/** A phone that stopped at `version`, with one of everything that version had. */
async function oldPhone(version: number) {
	db.close();
	name = `v${version}-${name}`;
	const stamps = { updatedAt: 5000, deletedAt: null };
	const open = { ...workout({ finishedAt: OPEN }), ...stamps };
	const gone = { ...workout(), updatedAt: 6000, deletedAt: 6000 };
	const rows: Record<string, unknown[]> = {
		workouts: [open, gone],
		sets: [
			{ ...set(open.id), ...stamps },
			{ ...set(open.id, { order: 1, doneAt: null }), ...stamps },
			{ ...set(gone.id), updatedAt: 5000, deletedAt: 6000, withWorkout: true },
		],
		routines: [{ ...routine(), ...stamps }],
		customExercises: [{ ...custom(), ...stamps }],
	};
	if (version >= 2) {
		rows.outbox = [{ kind: 'workouts', id: open.id, change: 'not sent yet' }];
		rows.meta = [{ key: 'account', value: 'mine' }];
	}
	if (version >= 3) {
		rows.diets = [{ id: 'diet' }];
		rows.days = [{ id: '2026-12-31' }];
	}
	const old = await openDatabase(name, MIGRATIONS.slice(0, version));
	const tables = Object.keys(rows) as Parameters<typeof old.transact>[0];
	await old.transact(tables, 'readwrite', undefined, async (tx, done) => {
		for (const table of tables) {
			for (const row of rows[table] ?? []) await tx.objectStore(table).put(row);
		}
		await done;
	});
	old.close();
	const before = new Map<string, unknown[]>();
	for (const table of tables) before.set(table, await raw(table));
	return { open, before };
}

test.each(MIGRATIONS.map((_, index) => index + 1))(
	'a phone on version %i comes to the newest with everything it had, and keeps working',
	async (version) => {
		const { open, before } = await oldPhone(version);
		db = await openDatabase(name);
		for (const [table, rows] of before) expect(await raw(table), table).toEqual(rows);
		expect(await db.openWorkout()).toMatchObject({ id: open.id });
		expect(await db.setsOf(open.id)).toHaveLength(2);
		await db.save({ sets: [set(open.id, { order: 2 })] });
		expect(await db.setsOf(open.id)).toHaveLength(3);
		expect(await waiting()).toContain(`workouts ${open.id}`);
		expect(await raw('diets')).toEqual(before.get('diets') ?? []);
	},
);

test.each(MIGRATIONS.slice(1).map((_, index) => index + 1))(
	'a phone on version %i that is full during the upgrade loses nothing and can try again',
	async (version) => {
		const { open, before } = await oldPhone(version);
		const create = IDBDatabase.prototype.createObjectStore;
		const last = vi.spyOn(IDBDatabase.prototype, 'createObjectStore').mockImplementation(function (
			this: IDBDatabase,
			...args
		) {
			if (args[0] === 'days') throw new DOMException('full', 'QuotaExceededError');
			return create.apply(this, args);
		});
		await expect(openDatabase(name)).rejects.toMatchObject({ name: 'QuotaExceededError' });
		last.mockRestore();
		if (version === 1) {
			failPuts('outbox');
			await expect(openDatabase(name)).rejects.toMatchObject({ name: 'QuotaExceededError' });
			vi.restoreAllMocks();
		}
		db = await openDatabase(name, MIGRATIONS.slice(0, version));
		for (const [table, rows] of before) expect(await raw(table), table).toEqual(rows);
		db.close();
		db = await openDatabase(name);
		expect(await db.setsOf(open.id)).toHaveLength(2);
	},
);
