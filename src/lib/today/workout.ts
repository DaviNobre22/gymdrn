import type { Workout } from '#lib/db/types.ts';

/** The workout finished last on the same day as `now`. `finished` has the newest first. */
export function doneToday(finished: readonly Workout[], now: number): Workout | null {
	const newest = finished[0];
	const isToday =
		newest && new Date(newest.finishedAt).toDateString() === new Date(now).toDateString();
	return isToday ? newest : null;
}
