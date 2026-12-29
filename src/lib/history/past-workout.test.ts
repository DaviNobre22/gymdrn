import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { newId, openDatabase } from '#lib/db/database.ts';
import {
	type Database,
	type Kind,
	OPEN,
	type Unstamped,
	type Workout,
	type WorkoutSet,
} from '#lib/db/types.ts';
import { progressOf } from './progress.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({
	database: async () => {
		if (!phone.database) throw new Error('No database');
		return phone.database;
	},
}));

const { PastWorkout } = await import('./past-workout.svelte.ts');

let db: Database;
let count = 0;
let failing = false;
let saves: Parameters<Database['save']>[];

beforeEach(async () => {
	db = await openDatabase(`past-${++count}`);
	failing = false;
	saves = [];
	phone.database = {
		...db,
		save: async (...args: Parameters<Database['save']>) => {
			saves.push(structuredClone(args));
			if (failing) throw new Error('The phone is full');
			return db.save(...args);
		},
	} satisfies Database;
});

afterEach(() => db.close());

type Numbers = [weight: number | null, reps: number | null, seconds?: number | null];

async function add(
	exercises: Record<string, Numbers[]>,
	more: Partial<Workout> = {},
): Promise<{ id: string; sets: Unstamped<WorkoutSet>[] }> {
	const finishedAt = more.finishedAt ?? 10_000;
	const workout: Unstamped<Workout> = {
		id: newId(),
		name: 'Push A',
		startedAt: 1000,
		exerciseIds: Object.keys(exercises),
		...more,
		finishedAt,
	};
	const sets = Object.entries(exercises).flatMap(([exerciseId, all], at) =>
		all.map(([weight, reps, seconds = null], order): Unstamped<WorkoutSet> => {
			const kind: Kind = seconds !== null ? 'time' : weight !== null ? 'weight' : 'reps';
			const doneAt = (finishedAt || 90_000) - 1000 + at * 100 + order;
			return {
				...{ id: newId(), workoutId: workout.id, exerciseId, order, kind },
				...{ weight, reps, seconds, doneAt },
			};
		}),
	);
	await db.save({ workouts: [workout], sets });
	return { id: workout.id, sets };
}

async function open(id: string) {
	const past = new PastWorkout(id);
	expect(past.status).toBe('loading');
	await past.load();
	return past;
}

const shown = (past: InstanceType<typeof PastWorkout>) =>
	past.exercises.map(({ exerciseId, sets }) => [
		exerciseId,
		sets.map(({ weight, reps, seconds }) => weight ?? reps ?? seconds),
	]);
const stored = async (id: string) =>
	(await db.setsOf(id)).map(({ exerciseId, order, weight }) => [exerciseId, order, weight]);
const idAt = (sets: Unstamped<WorkoutSet>[], index: number) => sets[index]?.id ?? '';
const best = async (exerciseId: string, kind: Kind) =>
	progressOf(await db.doneSets(exerciseId), kind)?.records[0]?.value;

test('shows the exercises in the order of the workout, and hides no set', async () => {
	const { id } = await add(
		{
			squat: [[100, 5]],
			bench: [
				[80, 8],
				[82.5, 6],
			],
			lost: [[1, 1]],
		},
		{ exerciseIds: ['bench', 'squat'] },
	);
	const past = await open(id);
	expect(past.status).toBe('ready');
	expect(past.workout).toMatchObject({ id, name: 'Push A' });
	expect(shown(past)).toEqual([
		['bench', [80, 82.5]],
		['squat', [100]],
		['lost', [1]],
	]);
});

test('a workout that is not there, was deleted or is still open is missing', async () => {
	expect((await open('nothing')).status).toBe('missing');
	const { id } = await add({ bench: [[80, 8]] });
	await db.save({}, { workouts: [id] });
	expect((await open(id)).status).toBe('missing');
	expect((await open((await add({ bench: [[80, 8]] }, { finishedAt: OPEN })).id)).status).toBe(
		'missing',
	);
});

test('a workout that can not be read says so and can be tried again', async () => {
	const { id } = await add({ bench: [[80, 8]] });
	const working = phone.database;
	phone.database = undefined;
	const past = await open(id);
	expect(past.status).toBe('failed');
	phone.database = working;
	await past.load();
	expect(past.status).toBe('ready');
});

test('correcting a set changes its numbers, not when it was done', async () => {
	const { id, sets } = await add({
		bench: [
			[80, 8],
			[100, 5],
		],
	});
	const past = await open(id);
	const before = past.workout?.updatedAt ?? 0;
	expect(await past.correct(idAt(sets, 1), { weight: 90, reps: 6, seconds: null })).toBe('saved');
	expect(shown(past)).toEqual([['bench', [80, 90]]]);
	const [, second] = await db.setsOf(id);
	expect(second).toMatchObject({ weight: 90, reps: 6, order: 1, doneAt: sets[1]?.doneAt });
	// The phone was told what this screen had seen, and the next write knows the new time.
	expect(saves[0]?.[2]).toMatchObject({ id, updatedAt: before });
	expect((await db.get('workouts', id))?.updatedAt).toBeGreaterThan(before);
	expect(await past.correct(idAt(sets, 0), { weight: 85, reps: 8, seconds: null })).toBe('saved');
	expect(await stored(id)).toEqual([
		['bench', 0, 85],
		['bench', 1, 90],
	]);
});

test('a failed write changes nothing, and works when tried again', async () => {
	const { id, sets } = await add({
		bench: [
			[80, 8],
			[100, 5],
		],
	});
	const past = await open(id);
	failing = true;
	expect(await past.correct(idAt(sets, 0), { weight: 1, reps: 1, seconds: null })).toBe('failed');
	expect(await past.removeSet(idAt(sets, 0))).toBe('failed');
	expect(await past.rename('Other')).toBe('failed');
	expect(await past.remove()).toBe('failed');
	expect(past.status).toBe('ready');
	expect(past.canUndo).toBe(false);
	expect(past.workout?.name).toBe('Push A');
	expect(shown(past)).toEqual([['bench', [80, 100]]]);
	failing = false;
	expect(await past.removeSet(idAt(sets, 0))).toBe('saved');
	failing = true;
	expect(await past.undo()).toBe('failed');
	expect(past.canUndo).toBe(true);
	failing = false;
	expect(await past.undo()).toBe('saved');
	expect(await stored(id)).toEqual([
		['bench', 0, 80],
		['bench', 1, 100],
	]);
});

test('removing a set writes nothing to the others, and Undo puts it back as it was', async () => {
	const { id, sets } = await add({
		bench: [
			[80, 8],
			[90, 6],
			[100, 5],
		],
	});
	const past = await open(id);
	const untouched = await db.get('sets', idAt(sets, 2));
	expect(await past.removeSet(idAt(sets, 1))).toBe('saved');
	expect(past.canUndo).toBe(true);
	expect(await stored(id)).toEqual([
		['bench', 0, 80],
		['bench', 2, 100],
	]);
	expect(await db.get('sets', idAt(sets, 2))).toMatchObject({ updatedAt: untouched?.updatedAt });
	// A correction in between stays.
	await past.correct(idAt(sets, 2), { weight: 105, reps: 5, seconds: null });
	expect(await past.undo()).toBe('saved');
	expect(past.canUndo).toBe(false);
	expect(shown(past)).toEqual([['bench', [80, 90, 105]]]);
	expect(await db.setsOf(id)).toMatchObject([
		{ order: 0, weight: 80 },
		{ id: idAt(sets, 1), order: 1, weight: 90, reps: 6, doneAt: sets[1]?.doneAt },
		{ order: 2, weight: 105 },
	]);
});

test('the last set of an exercise takes it along, and Undo brings it back to its place', async () => {
	const { id, sets } = await add({ bench: [[80, 8]], squat: [[100, 5]], row: [[60, 8]] });
	const past = await open(id);
	await past.removeSet(idAt(sets, 1));
	expect(shown(past)).toEqual([
		['bench', [80]],
		['row', [60]],
	]);
	expect((await db.get('workouts', id))?.exerciseIds).toEqual(['bench', 'row']);
	await past.undo();
	expect((await db.get('workouts', id))?.exerciseIds).toEqual(['bench', 'squat', 'row']);
	expect(shown(past).map(([name]) => name)).toEqual(['bench', 'squat', 'row']);
});

test('only the last removal can be undone, and not after it was dismissed', async () => {
	const { id, sets } = await add({
		bench: [
			[80, 8],
			[90, 6],
		],
	});
	const past = await open(id);
	await past.removeSet(idAt(sets, 0));
	await past.removeSet(idAt(sets, 1));
	// Nothing left, but the workout stays.
	expect(past.status).toBe('ready');
	expect(past.exercises).toEqual([]);
	await past.undo();
	expect(await stored(id)).toEqual([['bench', 1, 90]]);
	await past.removeSet(idAt(sets, 1));
	past.dismissUndo();
	expect(past.canUndo).toBe(false);
	await past.undo();
	expect(await stored(id)).toEqual([]);
});

test('two changes at once are both kept', async () => {
	const { id, sets } = await add({
		bench: [
			[80, 8],
			[90, 6],
			[100, 5],
		],
	});
	const past = await open(id);
	expect(
		await Promise.all([
			past.removeSet(idAt(sets, 0)),
			past.correct(idAt(sets, 2), { weight: 110, reps: 4, seconds: null }),
			past.rename('  Legs  '),
		]),
	).toEqual(['saved', 'saved', 'saved']);
	expect(await stored(id)).toEqual([
		['bench', 1, 90],
		['bench', 2, 110],
	]);
	expect((await db.get('workouts', id))?.name).toBe('Legs');
	expect(past.workout?.name).toBe('Legs');
	expect(shown(past)).toEqual([['bench', [90, 110]]]);
});

test('a workout changed elsewhere is read again, never overwritten', async () => {
	const { id, sets } = await add({
		bench: [
			[80, 8],
			[90, 6],
		],
	});
	const past = await open(id);
	await past.removeSet(idAt(sets, 1));
	const other = await open(id);
	await other.correct(idAt(sets, 0), { weight: 70, reps: 10, seconds: null });
	expect(await past.correct(idAt(sets, 0), { weight: 60, reps: 1, seconds: null })).toBe('changed');
	expect(past.canUndo).toBe(false);
	expect(shown(past)).toEqual([['bench', [70]]]);
	expect(await stored(id)).toEqual([['bench', 0, 70]]);
	// What was read again is the start of the next change.
	expect(await past.correct(idAt(sets, 0), { weight: 75, reps: 9, seconds: null })).toBe('saved');
	await db.save({}, { workouts: [id] });
	expect(await past.rename('Gone')).toBe('changed');
	expect(past.status).toBe('missing');
	expect(await db.get('workouts', id)).toBeUndefined();
});

test('deleting takes the workout and its sets', async () => {
	const { id } = await add({ bench: [[80, 8]] });
	const past = await open(id);
	expect(await past.remove()).toBe('saved');
	expect(past.status).toBe('deleted');
	expect(await db.get('workouts', id)).toBeUndefined();
	expect(await db.doneSets('bench')).toEqual([]);
});

test.each<[Kind, Numbers, Numbers, Numbers, number, number]>([
	['weight', [80, 8], [100, 5], [70, 5], 80, 100],
	['reps', [null, 10], [null, 15], [null, 8], 10, 15],
	['time', [null, null, 60], [null, null, 95], [null, null, 30], 60, 95],
])('a record of %s follows a correction, a removal, Undo and a deletion', async (kind, ...rest) => {
	const [low, high, worse, before, record] = rest;
	await add({ it: [low] }, { finishedAt: 5000 });
	const { id, sets } = await add({ it: [low, high] });
	const past = await open(id);
	const numbers = ([weight, reps, seconds = null]: Numbers) => ({ weight, reps, seconds });
	expect(await best('it', kind)).toBe(record);
	await past.correct(idAt(sets, 1), numbers(worse));
	expect(await best('it', kind)).toBe(before);
	await past.correct(idAt(sets, 1), numbers(high));
	expect(await best('it', kind)).toBe(record);
	await past.removeSet(idAt(sets, 1));
	expect(await best('it', kind)).toBe(before);
	await past.undo();
	expect(await best('it', kind)).toBe(record);
	await past.remove();
	expect(await best('it', kind)).toBe(before);
});
