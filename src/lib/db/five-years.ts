import type { Unstamped, Workout, WorkoutSet } from './types';

export interface GeneratedWorkout {
	workout: Unstamped<Workout>;
	sets: Unstamped<WorkoutSet>[];
}

/** 5 years of finished workouts ending at `end`, oldest first: 4 a week, 25 sets each. For tests only. */
export function* fiveYears(_options: { end: number; seed: number }): Generator<GeneratedWorkout> {
	yield* [];
	throw new Error('not implemented');
}
