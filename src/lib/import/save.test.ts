import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '../db/database';
import { type CustomExercise, type Database, OPEN, type WorkoutSet } from '../db/types';
import { fromCustom } from '../exercises/library';
import type { SyncDocument } from '../sync/protocol';
import { applyDocument, type OutboxEntry, readDocument } from '../sync/records';
import { type HevyFile, parseHevy } from './hevy';
import { reviewRows, toMatches } from './review';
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

test('an import asks the phone to flush to disk', async () => {
	const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
	await saveImport(db, file(bench()), matches);
	expect(spy).toHaveBeenCalledWith(expect.anything(), 'readwrite', { durability: 'strict' });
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

test('an own exercise comes back as the person left it', async () => {
	await saveImport(db, file(sled()), matches);
	const [own] = await db.list('customExercises');
	if (!own) throw new Error('No own exercise');
	const { updatedAt: _, deletedAt: __, ...plain } = own;
	await db.save({
		customExercises: [{ ...plain, name: 'My sled', notes: 'seat 4', primaryMuscles: ['chest'] }],
	});
	await db.save({}, { customExercises: [own.id] });
	const [gone] = (await everything())[2] as CustomExercise[];
	await saveImport(db, file(sled(), sled({ ...second })), matches);
	const [back] = await db.list('customExercises');
	expect(back).toMatchObject({ name: 'My sled', notes: 'seat 4', primaryMuscles: ['chest'] });
	expect(back?.updatedAt).toBeGreaterThan(gone?.updatedAt ?? Number.NaN);
});

test('bringing an own exercise back undoes its deletion and nothing later', async () => {
	const other = await openDatabase(`import-other-${count}`);
	try {
		await saveImport(db, file(sled()), matches);
		await saveImport(other, file(sled()), matches);
		const [own] = await db.list('customExercises');
		if (!own) throw new Error('No own exercise');
		const { updatedAt: _, deletedAt: __, ...plain } = own;
		const now = vi.spyOn(Date, 'now');
		now.mockReturnValue(1_800_000_000_000);
		await other.save({}, { customExercises: [own.id] });
		now.mockReturnValue(1_800_000_100_000);
		await db.save({ customExercises: [{ ...plain, name: 'My sled', notes: 'seat 4' }] });
		now.mockReturnValue(1_800_000_200_000);
		await saveImport(other, file(sled(), sled({ ...second })), matches);
		await syncPhones(other, db);
		for (const phone of [db, other]) {
			expect(await phone.list('customExercises')).toMatchObject([
				{ name: 'My sled', notes: 'seat 4' },
			]);
		}
	} finally {
		other.close();
	}
});

test('knows the equipment from the last brackets', async () => {
	const names = {
		Cable: 'cable',
		Kettlebell: 'kettlebells',
		Band: 'bands',
		'Smith Machine': 'machine',
		Barbell: 'barbell',
		Dumbbell: 'dumbbell',
		Weighted: null,
	};
	const rows = Object.keys(names).map((label) => sled({ exercise_title: `Odd one (${label})` }));
	await saveImport(db, file(...rows), matches);
	const own = await db.list('customExercises');
	expect(
		Object.fromEntries(own.map(({ name, equipment }) => [name.slice(9, -1), equipment])),
	).toEqual(names);
});

test('stamps an import as older than any real change', async () => {
	await saveImport(db, file(bench(), sled()), matches);
	const [workout] = await db.finishedWorkouts();
	if (!workout) throw new Error('No workout');
	expect(workout.updatedAt).toBeGreaterThanOrEqual(1);
	expect(workout.updatedAt).toBeLessThanOrEqual(60_000);
	expect(workout.namedAt).toBe(workout.updatedAt);
	const sets = await db.setsOf(workout.id);
	expect(new Set(sets.map((set) => set.updatedAt))).toEqual(new Set([workout.updatedAt]));
});

test('two phones in different time zones keep edits and never mix their times', async () => {
	const other = await openDatabase(`import-other-${count}`);
	const day = (i: number) => ({
		start_time: `${i + 1} Mar 2026, 08:00`,
		end_time: `${i + 1} Mar 2026, 09:00`,
	});
	const text = () =>
		file(
			...Array.from({ length: 12 }, (_, i) => [
				bench({ ...day(i) }),
				bench({ ...day(i), set_index: '1', reps: '5' }),
			]).flat(),
		);
	try {
		vi.stubEnv('TZ', 'Asia/Tokyo');
		const east = text();
		vi.stubEnv('TZ', 'America/Los_Angeles');
		const west = text();
		vi.unstubAllEnvs();
		// Only proves something if the zones really differ here.
		expect(west.workouts[0]?.startedAt).not.toBe(east.workouts[0]?.startedAt);

		await saveImport(db, east, matches);
		// The edit is made an hour after the workout, by the clock of the first phone.
		vi.spyOn(Date, 'now').mockReturnValue((east.workouts[0]?.finishedAt ?? 0) + 3_600_000);
		const [set, gone] = (await db.setsOf('hevy-20260301-0800')) as [WorkoutSet, WorkoutSet];
		const { updatedAt: _, deletedAt: __, ...plain } = set;
		await db.save({ sets: [{ ...plain, reps: 33 }] }, { sets: [gone.id] });
		vi.restoreAllMocks();

		await saveImport(other, west, matches);
		await syncPhones(other, db);
		for (const phone of [db, other]) {
			expect((await phone.setsOf('hevy-20260301-0800')).map((row) => row.reps)).toEqual([33]);
			for (const workout of (await phone.finishedWorkouts()).filter(
				(found) => found.id !== 'hevy-20260301-0800',
			)) {
				for (const row of await phone.setsOf(workout.id)) {
					expect(row.doneAt).toBeGreaterThan(workout.startedAt);
					expect(row.doneAt).toBeLessThanOrEqual(workout.finishedAt);
				}
			}
		}
	} finally {
		vi.unstubAllEnvs();
		other.close();
	}
});

test('remembers matches from workouts that are no longer in the file', async () => {
	const third = { start_time: '12 Mar 2026, 08:00', end_time: '12 Mar 2026, 09:00' };
	await saveImport(db, file(sled()), new Map([['Sled (Machine)', 'a']]));
	// Its start was corrected in Hevy, so it is another workout now.
	const moved = file(sled({ start_time: '9 Mar 2026, 08:15' }));
	expect((await checkImport(db, moved)).matches).toEqual(new Map([['Sled (Machine)', 'a']]));

	await saveImport(db, file(sled(), sled({ ...second })), new Map([['Sled (Machine)', 'b']]));
	// The second one, matched differently, was deleted in Hevy.
	const without = file(sled(), sled({ ...third }));
	expect((await checkImport(db, without)).matches).toEqual(new Map([['Sled (Machine)', 'b']]));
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

test('an own exercise always gets the same id, on every phone', async () => {
	await saveImport(db, file(sled()), matches);
	expect((await db.list('customExercises'))[0]?.id).toBe('hevy-79cd025d40232acff2507149bb451277');
	expect((await db.finishedWorkouts())[0]?.id).toBe('hevy-20260309-0805');
	expect((await db.setsOf('hevy-20260309-0805'))[0]?.id).toBe(
		'hevy-20260309-0805-79cd025d40232acf-80x8x0-0',
	);
});

/** What two phones have after both have synced. */
async function syncPhones(one: Database, other: Database): Promise<void> {
	const kinds = ['workouts', 'customExercises'] as const;
	const stores = ['workouts', 'sets', 'customExercises', 'routines'] as const;
	for (const [from, to] of [
		[one, other],
		[other, one],
	] as const) {
		const docs = await from.transact([...stores], 'readonly', undefined, async (tx) => {
			const found: SyncDocument[] = [];
			for (const kind of kinds) {
				for (const id of (await tx.objectStore(kind).getAllKeys()) as string[]) {
					const read = await readDocument(tx, kind, id);
					if (read.status === 'ok') found.push(read.doc);
				}
			}
			return found;
		});
		await to.transact([...stores], 'readwrite', undefined, async (tx, done) => {
			for (const doc of docs) await applyDocument(tx, doc);
			await done;
		});
	}
}

test('importing on a second phone never undoes what was changed on the first', async () => {
	const export1 = file(bench(), bench({ set_index: '1' }), sled(), sled({ ...second }));
	await saveImport(db, export1, matches);
	const [set, gone] = (await db.lastSets('bench')) as [WorkoutSet, WorkoutSet];
	const { updatedAt: _, deletedAt: __, ...plain } = set;
	await db.save({ sets: [{ ...plain, reps: 12 }] }, { sets: [gone.id] });
	await db.save({}, { workouts: ['hevy-20260311-0800'] });
	const workout = await db.get('workouts', 'hevy-20260309-0805');
	const [own] = await db.list('customExercises');
	if (!workout || !own) throw new Error('Nothing imported');
	const { updatedAt: _w, deletedAt: _wd, ...workoutPlain } = workout;
	const { updatedAt: _o, deletedAt: _od, ...ownPlain } = own;
	await db.save({
		workouts: [{ ...workoutPlain, name: 'My name' }],
		customExercises: [{ ...ownPlain, name: 'My sled', notes: 'seat 4' }],
	});

	const other = await openDatabase(`import-other-${count}`);
	try {
		await saveImport(other, export1, matches);
		await syncPhones(other, db);
		for (const phone of [db, other]) {
			expect(await phone.finishedWorkouts()).toMatchObject([{ name: 'My name' }]);
			expect((await phone.lastSets('bench')).map((row) => row.reps)).toEqual([12]);
			expect(await phone.list('customExercises')).toMatchObject([
				{ name: 'My sled', notes: 'seat 4' },
			]);
		}
	} finally {
		other.close();
	}
});

test('two phones with different exports of a workout keep every set of both', async () => {
	// Which phone wins depends on the content, so one workout could pass by luck.
	const days = Array.from({ length: 12 }, (_, i) => `${i + 1} Mar 2026`);
	const log = (...sets: [weight: string, reps: number][]) =>
		file(
			...days.flatMap((day) =>
				sets.map(([weight_kg, reps], i) =>
					bench({
						start_time: `${day}, 08:00`,
						end_time: `${day}, 09:00`,
						set_index: String(i),
						weight_kg,
						reps: String(reps),
					}),
				),
			),
		);
	const cases: [HevyFile, HevyFile, number[]][] = [
		[log(['80', 10], ['80', 9]), log(['80', 11], ['80', 10], ['80', 9]), [9, 10, 11]],
		[log(['80', 8], ['80', 6], ['80', 4]), log(['80', 6], ['80', 4]), [4, 6, 8]],
		[log(['80', 8], ['80', 8]), log(['80', 8], ['80', 8], ['80', 8]), [8, 8, 8]],
		// The new weighted set makes the old one count as 0 kg.
		[log(['', 7]), log(['', 7], ['10', 5]), [5, 7]],
	];
	for (const [i, [older, newer, expected]] of cases.entries()) {
		const one = await openDatabase(`import-one-${count}-${i}`);
		const other = await openDatabase(`import-two-${count}-${i}`);
		try {
			await saveImport(one, older, matches);
			await saveImport(other, newer, matches);
			await syncPhones(one, other);
			for (const phone of [one, other]) {
				for (const workout of await phone.finishedWorkouts()) {
					const sets = await phone.setsOf(workout.id);
					expect(sets.map((set) => set.reps ?? 0).sort((a, b) => a - b)).toEqual(expected);
				}
			}
		} finally {
			one.close();
			other.close();
		}
	}
});

test('two phones that matched differently agree on one of the two', async () => {
	const days = Array.from({ length: 12 }, (_, i) => ({
		start_time: `${i + 1} Mar 2026, 08:00`,
		end_time: `${i + 1} Mar 2026, 09:00`,
	}));
	const export1 = file(
		...days.flatMap((day) => [
			bench({ ...day }),
			bench({ ...day, set_index: '1' }),
			sled({ ...day }),
		]),
	);
	const other = await openDatabase(`import-other-${count}`);
	try {
		await saveImport(
			db,
			export1,
			new Map([
				['Bench Press (Barbell)', 'a'],
				['Sled (Machine)', 'z'],
			]),
		);
		await saveImport(
			other,
			export1,
			new Map([
				['Bench Press (Barbell)', 'z'],
				['Sled (Machine)', 'a'],
			]),
		);
		await syncPhones(db, other);
		for (const phone of [db, other]) {
			for (const workout of await phone.finishedWorkouts()) {
				const sets = await phone.setsOf(workout.id);
				const used = (exercise: string) => sets.filter((row) => row.exerciseId === exercise).length;
				expect(sets).toHaveLength(3);
				expect([...new Set(sets.map((row) => row.exerciseId))].sort()).toEqual(['a', 'z']);
				// The exercise shown first is the bench on both phones, so it has both sets.
				expect(used(workout.exerciseIds[0] ?? '')).toBe(2);
			}
		}
	} finally {
		other.close();
	}
});

test('is not confused by exercises that changed places in Hevy', async () => {
	await saveImport(db, file(bench(), sled()), new Map([...matches, ['Sled (Machine)', 'prowler']]));
	const newer = file(sled(), bench(), sled({ ...second }));
	expect((await checkImport(db, newer)).matches).toEqual(
		new Map([
			['Bench Press (Barbell)', 'bench'],
			['Sled (Machine)', 'prowler'],
		]),
	);
});

test('an own exercise shown in the review is the one the import uses', async () => {
	const look = async (...rows: Row[]) => {
		const { exercises, matches: remembered } = await checkImport(db, file(...rows));
		const own = (await db.list('customExercises')).map(fromCustom);
		return reviewRows(exercises, remembered, new Map(), own);
	};
	const reps = sled({ weight_kg: '' });
	const first = await look(reps);
	expect(first).toMatchObject([{ kind: 'reps', exercise: null }]);
	await saveImport(db, file(reps), toMatches(first));

	const weighted = [reps, sled({ ...second })];
	const later = await look(...weighted);
	const [own] = await db.list('customExercises');
	expect(later).toMatchObject([{ kind: 'weight', exercise: { id: own?.id, kind: 'reps' } }]);
	await saveImport(db, file(...weighted), toMatches(later));
	expect(await db.list('customExercises')).toEqual([own]);
	expect(await db.doneSets(own?.id ?? '')).toHaveLength(2);
});

test('forgets a match with an exercise that was deleted', async () => {
	const mine = {
		id: 'mine',
		name: 'Prowler',
		kind: 'weight' as const,
		equipment: null,
		primaryMuscles: [],
		secondaryMuscles: [],
		notes: '',
	};
	await db.save({ customExercises: [mine] });
	await saveImport(db, file(sled()), new Map([['Sled (Machine)', 'mine']]));
	const newer = file(sled(), sled({ ...second }));
	expect((await checkImport(db, newer)).matches.get('Sled (Machine)')).toBe('mine');

	await db.save({}, { customExercises: ['mine'] });
	expect((await checkImport(db, newer)).matches.has('Sled (Machine)')).toBe(false);

	// Deleted after the person chose it, before saving.
	await saveImport(db, newer, new Map([['Sled (Machine)', 'mine']]));
	const own = await db.list('customExercises');
	expect(own.map((exercise) => exercise.name)).toEqual(['Sled (Machine)']);
	expect(await db.doneSets(own[0]?.id ?? '')).toHaveLength(1);
});

test('says how an exercise is measured in the whole file, not only in what is new', async () => {
	const timed = sled({ ...second, weight_kg: '', reps: '', duration_seconds: '60' });
	await saveImport(db, file(sled()), matches);
	const check = await checkImport(db, file(sled(), timed));
	expect(check.exercises).toMatchObject([{ name: 'Sled (Machine)', kind: 'weight', sets: 1 }]);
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

test('saves nothing, and says nothing was saved, whichever table refuses its write', async () => {
	await saveImport(db, file(sled()), matches);
	const [own] = await db.list('customExercises');
	await db.save({}, { customExercises: [own?.id ?? ''] });
	await clearOutbox();
	const before = await everything();
	const saved = vi.fn();
	db.onSaved = saved;
	const { put } = IDBObjectStore.prototype;
	// Brings one own exercise back and makes another.
	const newer = file(
		sled(),
		sled({ ...second }),
		sled({ ...second, exercise_title: 'New' }),
		bench({ ...second }),
	);
	for (const table of ['workouts', 'sets', 'customExercises', 'outbox']) {
		const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
			this: IDBObjectStore,
			...args: Parameters<IDBObjectStore['put']>
		) {
			if (this.name === table) throw new DOMException('full', 'QuotaExceededError');
			return put.apply(this, args);
		});
		await expect(saveImport(db, newer, matches), table).rejects.toThrow('full');
		spy.mockRestore();
		expect(await everything(), table).toEqual(before);
		expect(await outbox(), table).toEqual([]);
	}
	expect(saved).not.toHaveBeenCalled();
	expect(await saveImport(db, newer, matches)).toEqual({ workouts: 1, sets: 3 });
	expect(saved).toHaveBeenCalledTimes(1);
});

test('an import that fails after its last record was accepted is not reported as saved', async () => {
	const { put } = IDBObjectStore.prototype;
	vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args: Parameters<IDBObjectStore['put']>
	) {
		const request = put.apply(this, args);
		const entry = args[0] as { kind?: string };
		if (this.name === 'outbox' && entry.kind === 'workouts') {
			request.addEventListener('success', () => this.transaction.abort());
		}
		return request;
	});
	const saved = vi.fn();
	db.onSaved = saved;
	await expect(saveImport(db, file(bench()), matches)).rejects.toThrow();
	vi.restoreAllMocks();
	expect((await everything()).flat()).toEqual([]);
	expect(saved).not.toHaveBeenCalled();
});

test('a look and an import both fail when the phone cannot be read, and change nothing', async () => {
	await saveImport(db, file(bench(), sled()), matches);
	const before = await everything();
	const newer = file(bench(), sled(), sled({ ...second }));
	const broken = () => {
		throw new DOMException('cannot read', 'DataError');
	};
	const look = () => checkImport(db, newer);
	const save = () => saveImport(db, newer, matches);
	for (const [spy, read] of [
		[vi.spyOn(IDBObjectStore.prototype, 'getAll'), look],
		[vi.spyOn(IDBIndex.prototype, 'getAll'), look],
		[vi.spyOn(IDBObjectStore.prototype, 'get'), look],
		[vi.spyOn(IDBObjectStore.prototype, 'getKey'), save],
		[vi.spyOn(IDBObjectStore.prototype, 'get'), save],
	] as const) {
		spy.mockImplementationOnce(broken);
		await expect(read()).rejects.toThrow('cannot read');
		spy.mockReset();
	}
	vi.restoreAllMocks();
	db.close();
	await expect(checkImport(db, newer)).rejects.toThrow();
	await expect(saveImport(db, newer, matches)).rejects.toThrow();
	db = await openDatabase(`import-${count}`);
	expect(await everything()).toEqual(before);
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
		['New', 1],
		['Sled (Machine)', 1],
	]);
});

test('a look tells the dates of the new workouts only', async () => {
	const first = file(bench());
	const [{ startedAt: march9 = 0 } = {}] = first.workouts;
	expect(await checkImport(db, first)).toMatchObject({ from: march9, to: march9 });
	await saveImport(db, first, matches);
	expect(await checkImport(db, first)).toMatchObject({ from: null, to: null });

	const third = { start_time: '12 Mar 2026, 08:00', end_time: '12 Mar 2026, 09:00' };
	const newer = file(bench({ ...third }), bench(), bench({ ...second }));
	const [, march11, march12] = newer.workouts.map(({ startedAt }) => startedAt);
	expect(await checkImport(db, newer)).toMatchObject({ from: march11, to: march12 });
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
