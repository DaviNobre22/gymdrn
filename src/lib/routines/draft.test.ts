import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import type { Database, Routine } from '#lib/db/types.ts';
import { DRAFT_ID, readDraft, startDraft } from './draft.ts';
import { createRoutine, RoutineEditor } from './editor.svelte.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => phone.database }));

let real: Database;
let count = 0;
let full = false;
let sent = 0;

beforeEach(async () => {
	real = await openDatabase(`draft-${++count}`);
	full = false;
	sent = 0;
	phone.database = {
		...real,
		onSaved: () => {
			sent++;
		},
		save: async (...args: Parameters<Database['save']>) => {
			if (full) throw new Error('The phone is full');
			return real.save(...args);
		},
		transact: ((...args: Parameters<Database['transact']>) =>
			full && args[1] === 'readwrite'
				? Promise.reject(new Error('The phone is full'))
				: real.transact(...args)) as Database['transact'],
	} satisfies Database;
});
afterEach(() => real.close());

const set = (reps: number | null) => ({
	...{ kind: 'weight' as const, weight: null, reps, seconds: null },
});
const outbox = () =>
	real.transact(['outbox'], 'readonly', undefined, (tx) => tx.objectStore('outbox').getAll());
const ids = async () => (await readDraft())?.exercises.map(({ exerciseId }) => exerciseId);

async function open() {
	const editor = new RoutineEditor(DRAFT_ID);
	await editor.load();
	expect(editor.status).toBe('ready');
	return editor;
}

test('a draft is kept apart from the routines, and nothing about it is sent', async () => {
	expect(await readDraft()).toBeNull();
	await startDraft('  Legs B ');
	expect(await readDraft()).toMatchObject({ name: 'Legs B', exercises: [] });
	const editor = await open();
	expect(await editor.addExercise('squat', 'weight', [set(8)])).toBe('saved');
	expect(await editor.addExercise('press', 'weight', [])).toBe('saved');
	expect(await editor.addSet('squat')).toBe('saved');
	expect(await editor.setNumbers('squat', 1, { weight: 80, reps: 6, seconds: null })).toBe('saved');
	expect(await editor.moveExercise('press', -1)).toBe('saved');
	expect(await editor.rename(' Legs C ')).toBe('saved');
	expect(editor.routine).toMatchObject({ id: DRAFT_ID, name: 'Legs C' });
	expect(await readDraft()).toMatchObject({
		name: 'Legs C',
		exercises: [
			{ exerciseId: 'press', sets: [set(null)] },
			{ exerciseId: 'squat', sets: [set(8), { ...set(6), weight: 80 }] },
		],
	});
	expect(await real.list('routines')).toEqual([]);
	expect(await outbox()).toEqual([]);
	expect(sent).toBe(0);
});

test('what was removed from a draft comes back where it was', async () => {
	await startDraft('Legs B');
	const editor = await open();
	for (const id of ['squat', 'press', 'curl']) await editor.addExercise(id, 'weight', []);
	expect(await editor.removeExercise('press')).toBe('saved');
	expect(await ids()).toEqual(['squat', 'curl']);
	expect(await editor.undo()).toBe('saved');
	expect(await ids()).toEqual(['squat', 'press', 'curl']);
});

test('starting again never writes over a draft that is there', async () => {
	await startDraft('Legs B');
	await (await open()).addExercise('squat', 'weight', []);
	const before = await readDraft();
	await startDraft('Other');
	expect(await readDraft()).toEqual(before);
});

test('finishing makes it the last routine, once, and leaves no draft', async () => {
	await createRoutine('a', 'Push A', []);
	await createRoutine('b', 'Pull A', []);
	await real.save({}, { routines: ['a'] });
	await startDraft('Legs B');
	const id = (await readDraft())?.id ?? '';
	const editor = await open();
	await editor.addExercise('squat', 'weight', [set(8)]);
	const before = sent;
	const results = await Promise.all([editor.finish(), editor.finish()]);
	expect(results[0]).toBe('saved');
	expect(editor.status).toBe('deleted');
	expect(await readDraft()).toBeNull();
	const routines = await real.list('routines');
	expect(routines.map(({ name }) => name)).toEqual(['Pull A', 'Legs B']);
	const made = routines[1] as Routine;
	expect(made).toMatchObject({
		...{ id, deletedAt: null, exercises: [{ exerciseId: 'squat', sets: [set(8)] }] },
	});
	expect(id).not.toBe(DRAFT_ID);
	expect(made.updatedAt).toBeGreaterThan(0);
	expect(made.orderedAt).toBeGreaterThan(0);
	expect(await outbox()).toContainEqual({
		...{ kind: 'routines', id, change: expect.any(String) },
	});
	expect(sent).toBe(before + 1);
	// The next one is another routine.
	await startDraft('Legs C');
	expect((await readDraft())?.id).not.toBe(id);
});

test('discarding leaves nothing', async () => {
	await startDraft('Legs B');
	const editor = await open();
	await editor.addExercise('squat', 'weight', []);
	expect(await editor.remove()).toBe('saved');
	expect(await readDraft()).toBeNull();
	expect(await real.list('routines')).toEqual([]);
	expect(await outbox()).toEqual([]);
	const again = new RoutineEditor(DRAFT_ID);
	await again.load();
	expect(again.status).toBe('missing');
});

test('a change, a finish or a discard that fails changes nothing, and works when tried again', async () => {
	await startDraft('Legs B');
	const editor = await open();
	await editor.addExercise('squat', 'weight', []);
	const before = await readDraft();
	full = true;
	expect(await editor.addExercise('press', 'weight', [])).toBe('failed');
	expect(await editor.finish()).toBe('failed');
	expect(await editor.remove()).toBe('failed');
	expect(editor.status).toBe('ready');
	full = false;
	expect(await readDraft()).toEqual(before);
	expect(await real.list('routines')).toEqual([]);
	expect(await editor.finish()).toBe('saved');
	expect(await real.list('routines')).toHaveLength(1);
});

test('a draft changed or finished in another window is never written over', async () => {
	await startDraft('Legs B');
	const [here, there] = [await open(), await open()];
	await there.addExercise('squat', 'weight', []);
	expect(await here.addExercise('press', 'weight', [])).toBe('changed');
	expect(here.routine?.exercises.map(({ exerciseId }) => exerciseId)).toEqual(['squat']);
	await there.addExercise('curl', 'weight', []);
	expect(await here.finish()).toBe('changed');
	expect(await real.list('routines')).toEqual([]);
	expect(await there.finish()).toBe('saved');
	expect(await here.addSet('squat')).toBe('changed');
	expect(here.status).toBe('missing');
	expect(await readDraft()).toBeNull();
	expect(await real.list('routines')).toHaveLength(1);
});

test('two changes within the same millisecond are still two changes', async () => {
	vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
	try {
		await startDraft('Legs B');
		const [here, there] = [await open(), await open()];
		await there.addExercise('squat', 'weight', []);
		expect(await here.addExercise('press', 'weight', [])).toBe('changed');
	} finally {
		vi.restoreAllMocks();
	}
});

test('a routine whose last exercise is just being removed is not finished', async () => {
	await startDraft('Legs B');
	const editor = await open();
	await editor.addExercise('squat', 'weight', []);
	const [removed, finished] = await Promise.all([editor.removeExercise('squat'), editor.finish()]);
	expect([removed, finished]).toEqual(['saved', 'failed']);
	expect(editor.status).toBe('ready');
	expect(await real.list('routines')).toEqual([]);
	expect(await readDraft()).toMatchObject({ name: 'Legs B', exercises: [] });
});

test('only a draft can be finished', async () => {
	await createRoutine('a', 'Push A', []);
	const editor = new RoutineEditor('a');
	await editor.load();
	expect(await editor.finish()).toBe('failed');
	expect(await real.list('routines')).toHaveLength(1);
});
