import 'fake-indexeddb/auto';
import { afterEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import type { Database } from '#lib/db/types.ts';
import { addToRoutine } from './add.ts';
import { createRoutine, RoutineEditor } from './editor.svelte.ts';
import { takeRoutineAdded } from './list-state.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => phone.database }));

let real: Database;
afterEach(() => real.close());

const exercise = (id: string) => ({
	...{ id, en: id, pt: id, kind: 'reps' as const, equipment: null },
	...{ primary: [], secondary: [], custom: false },
});

test('when the last sets can not be read it says so, and nothing is added', async () => {
	real = await openDatabase('add-to-routine');
	phone.database = real;
	await createRoutine('a', 'Push A', []);
	const editor = new RoutineEditor('a');
	await editor.load();
	const lastSets = () => Promise.reject(new Error('The phone could not read'));
	phone.database = { ...real, lastSets } satisfies Database;
	expect(await addToRoutine(editor, [exercise('plank'), exercise('curl')])).toBe('failed');
	expect((await real.get('routines', 'a'))?.exercises).toEqual([]);
	expect(takeRoutineAdded()).toBeNull();
	phone.database = real;
	expect(await addToRoutine(editor, [exercise('plank'), exercise('curl')])).toBe('saved');
	expect((await real.get('routines', 'a'))?.exercises).toMatchObject([
		{ exerciseId: 'plank' },
		{ exerciseId: 'curl' },
	]);
	expect(takeRoutineAdded()).toBe('plank');
});
