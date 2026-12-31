import { database } from '#lib/db/index.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import type { Result, RoutineEditor } from './editor.svelte.ts';
import { markRoutineAdded } from './list-state.ts';
import { setsLikeLast } from './routines.ts';

/** Adds them in this order, with sets like last time. The routine then shows the first one. */
export async function addToRoutine(
	editor: RoutineEditor,
	exercises: readonly Exercise[],
): Promise<Result> {
	try {
		const db = await database();
		const incoming = await Promise.all(
			exercises.map(async ({ id, kind }) => ({
				exerciseId: id,
				kind,
				sets: setsLikeLast(id, await db.lastSets(id)),
			})),
		);
		const result = await editor.addExercises(incoming);
		if (result === 'saved' && exercises[0]) markRoutineAdded(exercises[0].id);
		return result;
	} catch {
		return 'failed';
	}
}
