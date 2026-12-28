import 'fake-indexeddb/auto';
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
