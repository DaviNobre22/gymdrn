import type { Routine, RoutineExercise, Workout, WorkoutSet } from '#lib/db/types.ts';

type SetInput = Pick<
	WorkoutSet,
	'exerciseId' | 'order' | 'kind' | 'weight' | 'reps' | 'seconds' | 'doneAt'
>;

/** The done sets of a workout with their numbers, in exercise and set order. */
export function exercisesFrom(exerciseIds: string[], sets: SetInput[]): RoutineExercise[] {
	const grouped = new Map<string, SetInput[]>();
	for (const set of sets) {
		if (set.doneAt === null) continue;
		let list = grouped.get(set.exerciseId);
		if (!list) {
			list = [];
			grouped.set(set.exerciseId, list);
		}
		list.push(set);
	}

	const result: RoutineExercise[] = [];
	for (const exerciseId of exerciseIds) {
		const list = grouped.get(exerciseId);
		if (!list || list.length === 0) continue;
		list.sort((a, b) => a.order - b.order);
		result.push({
			exerciseId,
			sets: list.map(({ kind, weight, reps, seconds }) => ({ kind, weight, reps, seconds })),
		});
	}
	return result;
}

/** Sets for an exercise added by itself: as many as last time, with the weight left empty to follow it. */
export function setsLikeLast(exerciseId: string, last: SetInput[]): RoutineExercise['sets'] {
	const sets = exercisesFrom([exerciseId], last)[0]?.sets ?? [];
	return sets.map((set) => ({ ...set, weight: null }));
}

/** All routines starting with the one after the newest finished workout that matches by name. */
export function rotation(routines: Routine[], finished: Workout[]): Routine[] {
	if (routines.length === 0) return [];
	for (const workout of finished) {
		if (!workout.name) continue;
		const index = routines.findIndex((routine) => routine.name === workout.name);
		if (index >= 0) {
			const start = (index + 1) % routines.length;
			return [...routines.slice(start), ...routines.slice(0, start)];
		}
	}
	return [...routines];
}

/** `finishedAt` of the newest finished workout with this routine's exact name, if any. */
export function lastDone(routine: Routine, finished: Workout[]): number | null {
	if (!routine.name) return null;
	const match = finished.find((workout) => workout.name === routine.name);
	return match ? match.finishedAt : null;
}

export function setCount(exercises: RoutineExercise[]): number {
	let total = 0;
	for (const exercise of exercises) total += exercise.sets.length;
	return total;
}
