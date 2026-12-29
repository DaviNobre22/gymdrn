import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import { DRAFT_KEY, type Draft } from './draft-read.ts';

export { DRAFT_KEY, type Draft, readDraft } from './draft-read.ts';
export const DRAFT_ID = 'draft';

export async function startDraft(name: string): Promise<void> {
	const db = await database();
	await db.transact(['meta'], 'readwrite', { durability: 'strict' }, async (tx, done) => {
		const store = tx.objectStore('meta');
		const existing = (await store.get(DRAFT_KEY)) as { key: string; value: Draft } | undefined;
		if (existing?.value) return;
		const value: Draft = { id: newId(), name: name.trim(), exercises: [], updatedAt: Date.now() };
		const put = store.put({ key: DRAFT_KEY, value });
		put.catch(() => {});
		await Promise.all([put, done]);
	});
}
