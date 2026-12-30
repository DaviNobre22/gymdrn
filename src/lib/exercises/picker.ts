import { database } from '#lib/db/index.ts';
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

let last: PickerData | null = null;

/** What was read last, to show at once. `loadPicker` says if something changed since. */
export function peekPicker(): PickerData | null {
	return last;
}

/** Reads everything again. The same object as before while nothing changed. */
export async function loadPicker(): Promise<PickerData> {
	const [exercises, recent] = await Promise.all([
		loadExercises(),
		database().then((db) => db.recentExercises(Date.now() - RECENT_MS, RECENT_WORKOUTS)),
	]);
	const same =
		last?.exercises === exercises && JSON.stringify(last.recent) === JSON.stringify(recent);
	if (!last || !same) last = { exercises, recent };
	return last;
}
