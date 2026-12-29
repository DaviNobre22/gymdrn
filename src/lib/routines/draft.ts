import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import type { RoutineExercise } from '#lib/db/types.ts';

export const DRAFT_ID = 'draft';
export const DRAFT_KEY = 'routineDraft';

export interface Draft {
	id: string;
	name: string;
	exercises: RoutineExercise[];
	updatedAt: number;
}

type MetaRow = { key: string; value: Draft };

export async function readDraft(): Promise<Draft | null> {
	const db = await database();
	return db.transact(['meta'], 'readonly', undefined, async (tx) => {
		const row = (await tx.objectStore('meta').get(DRAFT_KEY)) as MetaRow | undefined;
		return row?.value ?? null;
	});
}

export async function startDraft(name: string): Promise<void> {
	const db = await database();
	await db.transact(['meta'], 'readwrite', { durability: 'strict' }, async (tx, done) => {
		const store = tx.objectStore('meta');
		const existing = (await store.get(DRAFT_KEY)) as MetaRow | undefined;
		if (existing?.value) return;
		const value: Draft = { id: newId(), name: name.trim(), exercises: [], updatedAt: Date.now() };
		const put = store.put({ key: DRAFT_KEY, value });
		put.catch(() => {});
		await Promise.all([put, done]);
	});
}
