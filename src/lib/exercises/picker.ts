import { database } from '#lib/db/index.ts';
import { type Database, OPEN, type Workout } from '#lib/db/types.ts';
import { loadExercises } from './library.ts';
import type { Exercise } from './types';

/** How far back "your exercises" go, and how many workouts to look at after a long break. */
const RECENT_MS = 90 * 24 * 60 * 60 * 1000;
const RECENT_WORKOUTS = 12;

/** What a list of exercises to pick from shows. */
export interface PickerData {
	exercises: Exercise[];
	/** The exercises of each recent workout, the last one first. */
	recent: string[][];
}

/** The exercises of each finished workout since `since`, the last finished first. */
export function recentExercises(db: Database, since: number): Promise<string[][]> {
	return db.transact(['workouts'], 'readonly', undefined, async (tx) => {
		const byFinished = tx.objectStore('workouts').index('byFinished');
		// One read of many rows: a cursor takes a trip to the database for each.
		const read = async (range: IDBKeyRange) => {
			const rows = (await byFinished.getAll(range)) as Workout[];
			return rows.filter((row) => row.deletedAt === null).reverse();
		};
		const recent = await read(IDBKeyRange.lowerBound(Math.max(since, OPEN + 1)));
		const found =
			recent.length >= RECENT_WORKOUTS
				? recent
				: (await read(IDBKeyRange.lowerBound(OPEN, true))).slice(0, RECENT_WORKOUTS);
		return found.map((row) => row.exerciseIds);
	});
}

let last: PickerData | null = null;

/** What was read last, to show at once. `loadPicker` says if something changed since. */
export function peekPicker(): PickerData | null {
	return last;
}

/** Reads everything again. The same object as before while nothing changed. */
export async function loadPicker(): Promise<PickerData> {
	const [exercises, recent] = await Promise.all([
		loadExercises(),
		database().then((db) => recentExercises(db, Date.now() - RECENT_MS)),
	]);
	const same =
		last?.exercises === exercises && JSON.stringify(last.recent) === JSON.stringify(recent);
	if (!last || !same) last = { exercises, recent };
	return last;
}
