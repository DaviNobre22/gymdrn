import type { SharedSet, SharedWorkout, SyncDocument } from '../protocol';

type Small = { name?: string; updatedAt?: number; deleted?: boolean };
type DocumentOf<K> = Extract<SyncDocument, { kind: K }>;

export const sharedSet = (id: string, more: Partial<SharedSet> = {}): SharedSet => ({
	id,
	exerciseId: 'bench',
	order: 0,
	kind: 'weight',
	weight: 80,
	reps: 8,
	seconds: null,
	doneAt: 1500,
	updatedAt: 1500,
	deleted: false,
	...more,
});

export const workoutDocument = (
	id: string,
	more: Partial<SharedWorkout> = {},
): DocumentOf<'workouts'> => ({
	kind: 'workouts',
	data: {
		id,
		name: 'Push A',
		startedAt: 1000,
		finishedAt: 2000,
		exerciseIds: ['bench'],
		updatedAt: 2000,
		deleted: false,
		sets: [sharedSet(`${id}-1`)],
		...more,
	},
});

export const routineDocument = (id: string, more: Small = {}): DocumentOf<'routines'> => ({
	kind: 'routines',
	data: {
		id,
		name: 'Push A',
		order: 0,
		exercises: [
			{ exerciseId: 'bench', sets: [{ kind: 'weight', weight: 80, reps: 8, seconds: null }] },
		],
		updatedAt: 1000,
		deleted: false,
		...more,
	},
});

export const exerciseDocument = (id: string, more: Small = {}): DocumentOf<'customExercises'> => ({
	kind: 'customExercises',
	data: {
		id,
		name: 'Sled push',
		kind: 'time',
		equipment: null,
		primaryMuscles: ['quadriceps'],
		secondaryMuscles: [],
		notes: '',
		updatedAt: 1000,
		deleted: false,
		...more,
	},
});
