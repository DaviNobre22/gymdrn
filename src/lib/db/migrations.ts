import type { IDBPDatabase, IDBPTransaction } from 'idb';

/** Upgrades the database by one version. Never change one that has shipped; add another. */
export type Migration = (
	db: IDBPDatabase<unknown>,
	tx: IDBPTransaction<unknown, string[], 'versionchange'>,
) => void | Promise<void>;

/** `MIGRATIONS[n]` upgrades from version n to n + 1. */
export const MIGRATIONS: readonly Migration[] = [
	(db) => {
		const workouts = db.createObjectStore('workouts', { keyPath: 'id' });
		workouts.createIndex('byFinished', 'finishedAt');

		const sets = db.createObjectStore('sets', { keyPath: 'id' });
		sets.createIndex('byWorkout', 'workoutId');
		sets.createIndex('byExercise', ['exerciseId', 'doneAt']);

		const routines = db.createObjectStore('routines', { keyPath: 'id' });
		routines.createIndex('byOrder', 'order');

		const customExercises = db.createObjectStore('customExercises', { keyPath: 'id' });
		customExercises.createIndex('byName', 'name');
	},
];
