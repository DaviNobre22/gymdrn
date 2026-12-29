import { database } from '#lib/db/index.ts';
import type { RoutineExercise } from '#lib/db/types.ts';

export const DRAFT_KEY = 'routineDraft';

export interface Draft {
	id: string;
	name: string;
	exercises: RoutineExercise[];
	updatedAt: number;
}

export async function readDraft(): Promise<Draft | null> {
	const db = await database();
	return db.transact(['meta'], 'readonly', undefined, async (tx) => {
		const row = (await tx.objectStore('meta').get(DRAFT_KEY)) as
			| { key: string; value: Draft }
			| undefined;
		return row?.value ?? null;
	});
}
