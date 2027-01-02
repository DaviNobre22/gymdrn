import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import type { Database, RoutineExercise } from '#lib/db/types.ts';
import { createRoutine, moveRoutine, RoutineEditor } from './editor.svelte.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => phone.database }));

let real: Database;
let count = 0;
let full = false;

beforeEach(async () => {
	real = await openDatabase(`routines-${++count}`);
	full = false;
	phone.database = {
		...real,
		save: async (...args: Parameters<Database['save']>) => {
			if (full) throw new Error('The phone is full');
			return real.save(...args);
		},
		transact: ((...args: Parameters<Database['transact']>) =>
			full
				? Promise.reject(new Error('The phone is full'))
				: real.transact(...args)) as Database['transact'],
	} satisfies Database;
});
afterEach(() => real.close());

const reps = (value: number | null) => ({
	...{ kind: 'weight' as const, weight: null, reps: value, seconds: null },
});
const PLAN: RoutineExercise[] = [
	{ exerciseId: 'squat', sets: [reps(8), reps(6)] },
	{ exerciseId: 'bench', sets: [reps(10)] },
	{ exerciseId: 'row', sets: [reps(12)] },
];
const kept = async (id = 'a') => (await real.get('routines', id))?.exercises;
const ids = async (id = 'a') => (await kept(id))?.map(({ exerciseId }) => exerciseId);
const list = async () => (await real.list('routines')).map(({ id }) => id);

async function open(id = 'a') {
	if (!(await real.get('routines', id))) await createRoutine(id, 'Push A', PLAN);
	const editor = new RoutineEditor(id);
	await editor.load();
	expect(editor.status).toBe('ready');
	return editor;
}

test('new routines go last, and saving one again makes no second one', async () => {
	await createRoutine('a', '  Push A ', PLAN);
	await createRoutine('b', 'Pull A', []);
	await createRoutine('a', 'Push A', PLAN);
	expect(await list()).toEqual(['a', 'b']);
	expect(await real.get('routines', 'a')).toMatchObject({ name: 'Push A', exercises: PLAN });
	// Also after one in the middle is gone.
	await createRoutine('c', 'Legs', []);
	await real.save({}, { routines: ['a'] });
	await createRoutine('d', 'Push B', []);
	expect(await list()).toEqual(['b', 'c', 'd']);
});

test('routines move up and down, also when two had the same place', async () => {
	await real.save({
		routines: ['a', 'b', 'c'].map((id) => ({ id, name: id, order: 0, exercises: PLAN })),
	});
	expect((await moveRoutine('a', 1)).map(({ id }) => id)).toEqual(['b', 'a', 'c']);
	expect(await list()).toEqual(['b', 'a', 'c']);
	await moveRoutine('c', -1);
	expect(await list()).toEqual(['b', 'c', 'a']);
	// Past the ends nothing changes, and nothing in them is lost.
	await moveRoutine('b', -1);
	await moveRoutine('a', 1);
	expect(await list()).toEqual(['b', 'c', 'a']);
	expect(await kept('c')).toEqual(PLAN);
	full = true;
	await expect(moveRoutine('b', 1)).rejects.toThrow();
	expect(await list()).toEqual(['b', 'c', 'a']);
});

test('every edit is on the phone at once', async () => {
	const editor = await open();
	expect(await editor.rename('  Push B ')).toBe('saved');
	expect(editor.routine?.name).toBe('Push B');
	const numbers = { weight: 82.5, reps: null, seconds: null };
	expect(await editor.setNumbers('squat', 1, numbers)).toBe('saved');
	expect((await kept())?.[0]?.sets[1]).toEqual({ kind: 'weight', ...numbers });
	// A new set is like the one above it.
	expect(await editor.addSet('squat')).toBe('saved');
	expect((await kept())?.[0]?.sets).toHaveLength(3);
	expect((await kept())?.[0]?.sets[2]).toEqual({ kind: 'weight', ...numbers });
	expect(await editor.moveExercise('row', -1)).toBe('saved');
	expect(await ids()).toEqual(['squat', 'row', 'bench']);
	expect(await editor.addExercise('plank', 'time', [])).toBe('saved');
	expect((await kept())?.at(-1)).toEqual({
		exerciseId: 'plank',
		sets: [{ kind: 'time', weight: null, reps: null, seconds: null }],
	});
	// An exercise is in a routine once, as in a workout.
	expect(await editor.addExercise('squat', 'weight', [reps(3)])).toBe('saved');
	expect(await ids()).toEqual(['squat', 'row', 'bench', 'plank']);
	expect((await kept())?.[0]?.sets).toHaveLength(3);
	expect(editor.routine?.exercises).toEqual(await kept());
	expect((await real.get('routines', 'a'))?.name).toBe('Push B');
});

test('several exercises are added in one go, in the order given', async () => {
	const editor = await open();
	const add = (...picked: string[]) =>
		editor.addExercises(picked.map((exerciseId) => ({ exerciseId, kind: 'reps', sets: [] })));
	full = true;
	expect(await add('plank', 'curl')).toBe('failed');
	expect(await ids()).toEqual(['squat', 'bench', 'row']);
	full = false;
	expect(await add('plank', 'bench', 'curl')).toBe('saved');
	expect(await ids()).toEqual(['squat', 'bench', 'row', 'plank', 'curl']);
	expect(editor.routine?.exercises).toEqual(await kept());
});

test('changes asked for at the same time are all kept', async () => {
	const editor = await open();
	const all = [editor.addSet('squat'), editor.addSet('squat'), editor.moveExercise('row', -1)];
	expect(await Promise.all(all)).toEqual(['saved', 'saved', 'saved']);
	expect((await kept())?.[0]?.sets).toHaveLength(4);
	expect(await ids()).toEqual(['squat', 'row', 'bench']);
});

test('what was removed comes back where it was', async () => {
	const editor = await open();
	await editor.removeSet('squat', 0);
	expect((await kept())?.[0]?.sets).toEqual([reps(6)]);
	expect(editor.canUndo).toBe(true);
	expect(await editor.undo()).toBe('saved');
	expect(await kept()).toEqual(PLAN);
	expect(editor.canUndo).toBe(false);
	await editor.removeExercise('bench');
	expect(await ids()).toEqual(['squat', 'row']);
	await editor.undo();
	expect(await kept()).toEqual(PLAN);
	// The last set takes its exercise with it.
	await editor.removeSet('bench', 0);
	expect(await ids()).toEqual(['squat', 'row']);
	await editor.undo();
	expect(await kept()).toEqual(PLAN);
	// Undo never takes back a later change.
	await editor.removeSet('squat', 0);
	await editor.addSet('row');
	expect(editor.canUndo).toBe(false);
	expect((await kept())?.[2]?.sets).toHaveLength(2);
});

test('a failed change changes nothing, and works when tried again', async () => {
	const editor = await open();
	full = true;
	expect(await editor.addSet('squat')).toBe('failed');
	expect(await editor.removeExercise('squat')).toBe('failed');
	expect(editor.canUndo).toBe(false);
	expect(await editor.remove()).toBe('failed');
	expect(editor.status).toBe('ready');
	expect(editor.routine?.exercises).toEqual(PLAN);
	expect(await kept()).toEqual(PLAN);
	full = false;
	expect(await editor.removeExercise('squat')).toBe('saved');
	full = true;
	expect(await editor.undo()).toBe('failed');
	expect(editor.canUndo).toBe(true);
	full = false;
	expect(await editor.undo()).toBe('saved');
	expect(await kept()).toEqual(PLAN);
});

test('a change saved but not read back is never called "not saved"', async () => {
	const editor = await open();
	const working = phone.database as Database;
	let wrote = false;
	phone.database = {
		...working,
		save: async (...args: Parameters<Database['save']>) => {
			await real.save(...args);
			wrote = true;
		},
		get: (async (...args: Parameters<Database['get']>) => {
			if (wrote) throw new Error('broken');
			return real.get(...args);
		}) as Database['get'],
	} satisfies Database;
	expect(await editor.removeExercise('squat')).toBe('saved');
	expect(editor.status).toBe('failed');
	expect(editor.canUndo).toBe(false);
	expect(await ids()).toEqual(['bench', 'row']);
	phone.database = working;
	await editor.load();
	expect(editor.routine?.exercises).toEqual(await kept());
});

test('a routine changed or deleted elsewhere is never written over', async () => {
	const editor = await open();
	const other = await open();
	await other.removeExercise('squat');
	expect(await editor.addSet('bench')).toBe('changed');
	expect(await ids()).toEqual(['bench', 'row']);
	expect((await kept())?.[0]?.sets).toHaveLength(1);
	// It shows what the phone has, and goes on from there.
	expect(editor.routine?.exercises).toEqual(await kept());
	expect(await editor.addSet('bench')).toBe('saved');
	expect(await other.load()).toBeUndefined();
	expect(await other.remove()).toBe('saved');
	expect(other.status).toBe('deleted');
	expect(await editor.addSet('bench')).toBe('changed');
	expect(editor.status).toBe('missing');
	expect(await list()).toEqual([]);
});

test('a routine that is not there says so', async () => {
	const editor = new RoutineEditor('none');
	expect(editor.status).toBe('loading');
	await editor.load();
	expect(editor.status).toBe('missing');
	phone.database = { ...real, get: async () => Promise.reject(new Error('broken')) };
	await editor.load();
	expect(editor.status).toBe('failed');
});

test('a change that arrives between reading and writing is never written over', async () => {
	const editor = await open();
	const working = phone.database as Database;
	let arrives = true;
	phone.database = {
		...working,
		save: async (...args: Parameters<Database['save']>) => {
			if (arrives) {
				arrives = false;
				await real.save({ routines: [{ id: 'a', name: 'From sync', order: 0, exercises: [] }] });
			}
			return real.save(...args);
		},
	} satisfies Database;
	expect(await editor.addSet('squat')).toBe('changed');
	expect(editor.routine).toMatchObject({ name: 'From sync', exercises: [] });
	expect(await real.get('routines', 'a')).toMatchObject({ name: 'From sync', exercises: [] });
	expect(await editor.rename('Mine')).toBe('saved');
});

test('a move changes only the place, so it never counts as an edit of the routine', async () => {
	const editor = await open();
	await createRoutine('b', 'Pull A', []);
	const before = await real.get('routines', 'a');
	await moveRoutine('b', -1);
	const after = await real.get('routines', 'a');
	expect(after).toMatchObject({ order: 1, updatedAt: before?.updatedAt, exercises: PLAN });
	expect(await editor.addSet('squat')).toBe('saved');
	expect(await list()).toEqual(['b', 'a']);
});

test('moving a routine that is no longer there moves nothing', async () => {
	for (const id of ['a', 'b', 'c', 'gone']) await createRoutine(id, id, PLAN);
	await real.save({}, { routines: ['gone'] });
	await moveRoutine('gone', 1);
	await moveRoutine('gone', -1);
	expect(await list()).toEqual(['a', 'b', 'c']);
});

test('a move that lands while an edit is being saved is kept', async () => {
	const editor = await open();
	await createRoutine('b', 'Pull A', []);
	const working = phone.database as Database;
	phone.database = {
		...working,
		save: async (...args: Parameters<Database['save']>) => {
			await moveRoutine('b', -1);
			return real.save(...args);
		},
	} satisfies Database;
	expect(await editor.addSet('squat')).toBe('saved');
	expect(await list()).toEqual(['b', 'a']);
});

test('setAllNumbers updates every set of one exercise atomically and keeps pending undo', async () => {
	const editor = await open();
	await editor.removeSet('row', 0);
	expect(editor.canUndo).toBe(true);

	const numbers = { weight: 100, reps: 5, seconds: null };
	expect(await editor.setAllNumbers('missing', numbers)).toBe('failed');
	expect(await editor.setAllNumbers('squat', numbers)).toBe('saved');
	expect(editor.canUndo).toBe(true);
	expect((await kept())?.[0]?.sets).toEqual([
		{ kind: 'weight', ...numbers },
		{ kind: 'weight', ...numbers },
	]);
	// Other exercises are unchanged.
	expect((await kept())?.[1]?.sets).toEqual([reps(10)]);

	full = true;
	expect(await editor.setAllNumbers('squat', { weight: 120, reps: 3, seconds: null })).toBe(
		'failed',
	);
	expect((await kept())?.[0]?.sets).toEqual([
		{ kind: 'weight', ...numbers },
		{ kind: 'weight', ...numbers },
	]);
});
