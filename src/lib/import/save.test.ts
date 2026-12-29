import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '../db/database';
import { type Database, OPEN, type WorkoutSet } from '../db/types';
import type { OutboxEntry } from '../sync/records';
import { parseHevy } from './hevy';
import { checkImport, saveImport } from './save';
import { hevyFile, type Row, row } from './test/hevy-file';

let db: Database;
let count = 0;

beforeEach(async () => {
	db = await openDatabase(`import-${++count}`);
});

afterEach(() => {
	vi.restoreAllMocks();
	db.close();
});

const second = { start_time: '11 Mar 2026, 08:00', end_time: '11 Mar 2026, 09:00' };
const bench = (more: Partial<Row> = {}) =>
	row({ exercise_title: 'Bench Press (Barbell)', ...more });
const sled = (more: Partial<Row> = {}) => row({ exercise_title: 'Sled (Machine)', ...more });
const file = (...rows: Row[]) => parseHevy(hevyFile(rows));
const matches = new Map([['Bench Press (Barbell)', 'bench']]);

const outbox = () =>
	db.transact(['outbox'], 'readonly', undefined, async (tx) => {
		const rows = (await tx.objectStore('outbox').getAll()) as OutboxEntry[];
		return rows.map(({ kind, id }) => `${kind} ${id}`).sort();
	});

const clearOutbox = () =>
	db.transact(['outbox'], 'readwrite', undefined, async (tx, done) => {
		await tx.objectStore('outbox').clear();
		await done;
	});

const everything = () =>
	db.transact(['workouts', 'sets', 'customExercises', 'routines'], 'readonly', undefined, (tx) =>
		Promise.all([
			tx.objectStore('workouts').getAll(),
			tx.objectStore('sets').getAll(),
			tx.objectStore('customExercises').getAll(),
			tx.objectStore('routines').getAll(),
		]),
	);

test('saves workouts and done sets where the app finds them', async () => {
	const result = await saveImport(db, file(bench(), bench({ set_index: '1', reps: '6' })), matches);
	expect(result).toEqual({ workouts: 1, sets: 2 });

	const [workout] = await db.finishedWorkouts();
	expect(workout).toMatchObject({
		id: 'hevy-20260309-0805',
		name: 'Push day',
		exerciseIds: ['bench'],
		deletedAt: null,
	});
	const sets = await db.lastSets('bench');
	expect(sets.map(({ order, weight, reps }) => [order, weight, reps])).toEqual([
		[0, 80, 8],
		[1, 80, 6],
	]);
	const times = sets.map((set) => set.doneAt ?? Number.NaN);
	expect(times[0]).toBeGreaterThan(workout?.startedAt ?? Number.NaN);
	expect(times[1]).toBeGreaterThan(times[0] ?? Number.NaN);
	expect(times[1]).toBeLessThanOrEqual(workout?.finishedAt ?? Number.NaN);
	expect(times.every(Number.isInteger)).toBe(true);
});

test('makes an own exercise for a name without a match, once', async () => {
	await saveImport(db, file(sled(), sled({ ...second })), matches);
	const own = await db.list('customExercises');
	expect(own).toMatchObject([
		{ name: 'Sled (Machine)', kind: 'weight', equipment: 'machine', primaryMuscles: [], notes: '' },
	]);
	expect(own[0]?.id.length).toBeLessThanOrEqual(100);
	expect(await db.doneSets(own[0]?.id ?? '')).toHaveLength(2);
});

test('gives different names different own exercises, in any alphabet', async () => {
	await saveImport(
		db,
		file(
			sled({ exercise_title: 'жим' }),
			sled({ exercise_title: 'тяга' }),
			sled({ exercise_title: 'x'.repeat(300) }),
		),
		matches,
	);
	const own = await db.list('customExercises');
	expect(new Set(own.map((exercise) => exercise.id)).size).toBe(3);
	expect(own.every((exercise) => exercise.id.length <= 100)).toBe(true);
});

test('two Hevy exercises matched to the same one share its place and count up', async () => {
	await saveImport(
		db,
		file(
			sled({ exercise_title: 'A', reps: '5' }),
			sled({ exercise_title: 'B', reps: '4' }),
			sled({ exercise_title: 'A', set_index: '1', reps: '3' }),
		),
		new Map([
			['A', 'row'],
			['B', 'row'],
		]),
	);
	expect((await db.finishedWorkouts())[0]?.exerciseIds).toEqual(['row']);
	const sets = await db.lastSets('row');
	expect(sets.map((set) => set.order)).toEqual([0, 1, 2]);
	expect(new Set(sets.map((set) => set.id)).size).toBe(3);
});

test('sends what it added to the backup and tells the app once', async () => {
	const saved = vi.fn();
	db.onSaved = saved;
	await saveImport(db, file(bench(), sled()), matches);
	const own = await db.list('customExercises');
	expect(await outbox()).toEqual([`customExercises ${own[0]?.id}`, 'workouts hevy-20260309-0805']);
	expect(saved).toHaveBeenCalledTimes(1);
});

test('the same file again changes nothing at all', async () => {
	const saved = vi.fn();
	const export1 = file(bench(), sled());
	await saveImport(db, export1, matches);
	await clearOutbox();
	const before = await everything();
	db.onSaved = saved;

	expect(await checkImport(db, export1)).toMatchObject({ workouts: 0, sets: 0 });
	expect(await saveImport(db, export1, matches)).toEqual({ workouts: 0, sets: 0 });
	expect(await everything()).toEqual(before);
	expect(await outbox()).toEqual([]);
	expect(saved).not.toHaveBeenCalled();
});

test('two imports of the same file at once add it once', async () => {
	const export1 = file(bench(), sled());
	const results = await Promise.all([
		saveImport(db, export1, matches),
		saveImport(db, export1, matches),
	]);
	expect(results.map((result) => result.workouts).sort()).toEqual([0, 1]);
	expect(await db.finishedWorkouts()).toHaveLength(1);
});

test('a newer export adds only what is new', async () => {
	await saveImport(db, file(bench()), matches);
	const newer = file(bench(), bench({ ...second, reps: '9' }));
	expect(await checkImport(db, newer)).toMatchObject({ workouts: 1, sets: 1 });
	expect(await saveImport(db, newer, matches)).toEqual({ workouts: 1, sets: 1 });
	expect(await db.doneSets('bench')).toHaveLength(2);
});

test('keeps what the person changed or deleted after importing', async () => {
	const export1 = file(bench(), sled({ ...second }));
	await saveImport(db, export1, matches);
	const [set] = (await db.setsOf('hevy-20260309-0805')) as [WorkoutSet];
	const { updatedAt: _, deletedAt: __, ...plain } = set;
	await db.save({ sets: [{ ...plain, reps: 12 }] });
	await db.save({}, { workouts: ['hevy-20260311-0800'] });
	const [own] = await db.list('customExercises');
	if (!own) throw new Error('No own exercise');
	const { updatedAt: _u, deletedAt: _d, ...ownPlain } = own;
	await db.save({ customExercises: [{ ...ownPlain, name: 'My sled' }] });
	const before = await everything();

	const third = { start_time: '12 Mar 2026, 08:00', end_time: '12 Mar 2026, 09:00' };
	await saveImport(db, export1, matches);
	expect(await everything()).toEqual(before);

	await saveImport(db, file(bench(), sled({ ...second }), sled({ ...third })), matches);
	expect((await db.setsOf('hevy-20260309-0805'))[0]?.reps).toBe(12);
	expect(await db.get('workouts', 'hevy-20260311-0800')).toBeUndefined();
	expect((await db.list('customExercises')).map((exercise) => exercise.name)).toEqual(['My sled']);
});

test('brings back a deleted own exercise only when new workouts need it', async () => {
	await saveImport(db, file(sled()), matches);
	const [own] = await db.list('customExercises');
	await db.save({}, { customExercises: [own?.id ?? ''] });

	await saveImport(db, file(sled()), matches);
	expect(await db.list('customExercises')).toEqual([]);

	await saveImport(db, file(sled(), sled({ ...second })), matches);
	expect((await db.list('customExercises')).map((exercise) => exercise.id)).toEqual([own?.id]);
});

test('an own exercise found by an earlier import still comes back when it was deleted', async () => {
	await saveImport(db, file(sled()), matches);
	const [own] = await db.list('customExercises');
	await db.save({}, { customExercises: [own?.id ?? ''] });
	const newer = file(sled(), sled({ ...second }));
	const check = await checkImport(db, newer);
	expect(check.matches.get('Sled (Machine)')).toBe(own?.id);
	await saveImport(db, newer, check.matches);
	expect((await db.list('customExercises')).map((exercise) => exercise.id)).toEqual([own?.id]);
});

test('does not touch the workout under way or anything logged here', async () => {
	await db.save({
		workouts: [
			{ id: 'open', name: 'Now', startedAt: 5000, finishedAt: OPEN, exerciseIds: ['bench'] },
			{ id: 'old', name: 'Old', startedAt: 1000, finishedAt: 2000, exerciseIds: ['bench'] },
		],
		sets: ['open', 'old'].map((workoutId) => ({
			id: `${workoutId}-set`,
			workoutId,
			exerciseId: 'bench',
			order: 0,
			kind: 'weight' as const,
			weight: 60,
			reps: 5,
			seconds: null,
			doneAt: 1500,
		})),
	});
	const mine = async () => [
		await db.get('workouts', 'open'),
		await db.get('workouts', 'old'),
		await db.setsOf('open'),
		await db.setsOf('old'),
	];
	const before = await mine();
	await saveImport(db, file(bench()), matches);
	expect(await mine()).toEqual(before);
	expect((await db.openWorkout())?.id).toBe('open');
});

test('saves nothing when one write fails', async () => {
	const { put } = IDBObjectStore.prototype;
	let sets = 0;
	vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args: Parameters<IDBObjectStore['put']>
	) {
		if (this.name === 'sets' && ++sets === 2) throw new DOMException('full', 'QuotaExceededError');
		return put.apply(this, args);
	});
	const saved = vi.fn();
	db.onSaved = saved;
	await expect(
		saveImport(db, file(bench(), sled(), bench({ ...second })), matches),
	).rejects.toThrow('full');
	vi.restoreAllMocks();
	expect((await everything()).flat()).toEqual([]);
	expect(await outbox()).toEqual([]);
	expect(saved).not.toHaveBeenCalled();
});

test('remembers how an exercise was matched last time', async () => {
	await saveImport(db, file(sled(), bench()), new Map([...matches, ['Sled (Machine)', 'prowler']]));
	const newer = file(
		sled(),
		bench(),
		sled({ ...second }),
		sled({ ...second, exercise_title: 'New' }),
	);
	const check = await checkImport(db, newer);
	expect(check.matches).toEqual(
		new Map([
			['Sled (Machine)', 'prowler'],
			['Bench Press (Barbell)', 'bench'],
		]),
	);
	// Only what is in new workouts needs a look.
	expect(check.exercises.map(({ name, sets }) => [name, sets])).toEqual([
		['Sled (Machine)', 1],
		['New', 1],
	]);
});

test('saves 5 years of workouts', async () => {
	const rows: Row[] = [];
	for (let day = 0; day < 1000; day++) {
		const date = new Date(2021, 0, 1 + day);
		const text = `${date.getDate()} ${date.toLocaleString('en', { month: 'short' })} ${date.getFullYear()}`;
		for (let i = 0; i < 20; i++) {
			rows.push(
				bench({
					start_time: `${text}, 08:00`,
					end_time: `${text}, 09:00`,
					exercise_title: `Exercise ${i >> 2}`,
					set_index: String(i & 3),
				}),
			);
		}
	}
	expect(await saveImport(db, file(...rows), new Map())).toEqual({ workouts: 1000, sets: 20_000 });
}, 60_000);
