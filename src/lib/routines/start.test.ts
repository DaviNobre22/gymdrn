import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import { type Database, OPEN, type RoutineExercise } from '#lib/db/types.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown, listFails: false }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => phone.database }));
vi.mock('#lib/exercises/library.ts', () => ({
	loadExercises: async () => {
		if (phone.listFails) throw new Error('No list');
		return [];
	},
}));

let store: typeof import('#lib/workout/store.svelte.ts')['workoutStore'];
let real: Database;
let count = 0;
let full = false;
let saves = 0;

const PLAN: RoutineExercise[] = [
	{
		exerciseId: 'squat',
		sets: [
			{ kind: 'weight', weight: 80, reps: 8, seconds: null },
			{ kind: 'weight', weight: null, reps: 6, seconds: null },
		],
	},
	{ exerciseId: 'plank', sets: [{ kind: 'time', weight: null, reps: null, seconds: 90 }] },
];

beforeEach(async () => {
	real = await openDatabase(`start-${++count}`);
	full = false;
	phone.listFails = false;
	saves = 0;
	phone.database = {
		...real,
		save: async (...args: Parameters<Database['save']>) => {
			saves++;
			if (full) throw new Error('The phone is full');
			return real.save(...args);
		},
	} satisfies Database;
	await real.save({ routines: [{ id: 'push', name: 'Push A', order: 0, exercises: PLAN }] });
	vi.resetModules();
	store = (await import('#lib/workout/store.svelte.ts')).workoutStore;
	await store.load();
});
afterEach(() => real.close());

const rows = async () => {
	const open = await real.openWorkout();
	const sets = open ? await real.setsOf(open.id) : [];
	return { open, sets };
};

test('a routine starts as a workout with its name, exercises and sets, in one write', async () => {
	expect(await store.start('push')).toBe(true);
	expect(saves).toBe(1);
	const { open, sets } = await rows();
	expect(open).toMatchObject({
		...{ name: 'Push A', finishedAt: OPEN, exerciseIds: ['squat', 'plank'] },
	});
	const of = (id: string) =>
		sets
			.filter(({ exerciseId }) => exerciseId === id)
			.map(({ order, kind, weight, reps, seconds, doneAt }) => ({
				...{ order, kind, weight, reps, seconds, doneAt },
			}));
	const none = { weight: null, reps: null, seconds: null, doneAt: null };
	expect(of('squat')).toEqual([
		{ ...none, order: 0, kind: 'weight', weight: 80, reps: 8 },
		{ ...none, order: 1, kind: 'weight', reps: 6 },
	]);
	expect(of('plank')).toEqual([{ ...none, order: 0, kind: 'time', seconds: 90 }]);
	expect(store.workout?.name).toBe('Push A');
	expect(
		store.setsByExercise.squat?.map(({ weightText, repsText }) => [weightText, repsText]),
	).toEqual([
		['80', '8'],
		['', '6'],
	]);
	expect(store.doneCount).toBe(0);
});

test('starting, doing and finishing never changes the routine, nor the other way round', async () => {
	await store.start('push');
	const [first] = store.setsByExercise.squat ?? [];
	if (!first) throw new Error('No set');
	store.updateField(first, 'weight', '100');
	store.toggleDone(first, 0);
	store.removeExercise('plank');
	expect(await store.finish('Push A')).toBe(true);
	expect((await real.get('routines', 'push'))?.exercises).toEqual(PLAN);

	const [past] = await real.finishedWorkouts();
	const before = { past, sets: await real.setsOf(past?.id ?? '') };
	expect(before.sets).toHaveLength(1);
	await real.save({ routines: [{ id: 'push', name: 'Other', order: 0, exercises: [] }] });
	await real.save({}, { routines: ['push'] });
	const [after] = await real.finishedWorkouts();
	expect({ past: after, sets: await real.setsOf(after?.id ?? '') }).toEqual(before);
});

test('a routine started twice makes two separate workouts', async () => {
	await store.start('push');
	const first = (await rows()).sets.map(({ id }) => id);
	await store.discard();
	await store.start('push');
	const second = (await rows()).sets.map(({ id }) => id);
	expect(second).toHaveLength(3);
	expect(second.some((id) => first.includes(id))).toBe(false);
});

test('a failed start leaves nothing behind, and the next try makes one workout', async () => {
	full = true;
	expect(await store.start('push')).toBe(false);
	expect(store.actionError).toBe('startFailed');
	expect(store.status).toBe('none');
	expect((await rows()).open).toBeUndefined();
	full = false;
	const both = await Promise.all([store.start('push'), store.start('push')]);
	expect(both).toEqual([true, false]);
	expect((await rows()).sets).toHaveLength(3);
	expect(store.actionError).toBeNull();
});

test('a routine deleted meanwhile starts nothing', async () => {
	await real.save({}, { routines: ['push'] });
	expect(await store.start('push')).toBe(false);
	expect(store.actionError).toBe('startFailed');
	expect((await rows()).open).toBeUndefined();
});

test('a workout saved but not read is never called "not started"', async () => {
	phone.listFails = true;
	expect(await store.start('push')).toBe(false);
	expect(store.actionError).toBeNull();
	expect(store.status).toBe('failed');
	phone.listFails = false;
	await store.load();
	expect(store.status).toBe('open');
	expect(store.workout?.exerciseIds).toEqual(['squat', 'plank']);
	expect((await rows()).sets).toHaveLength(3);
});

test('the workout just finished is known until the notice goes', async () => {
	await store.start('push');
	const [first] = store.setsByExercise.squat ?? [];
	if (!first) throw new Error('No set');
	store.toggleDone(first, 0);
	expect(await store.finish(' Heavy ')).toBe(true);
	const [past] = await real.finishedWorkouts();
	expect(store.savedNotice).toEqual({ id: past?.id, name: 'Heavy' });
	store.dismissSavedNotice();
	expect(store.savedNotice).toBeNull();
});
