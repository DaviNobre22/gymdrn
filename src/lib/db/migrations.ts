import type { IDBPDatabase, IDBPTransaction } from 'idb';

/**
 * Upgrades the database by one version. Never change one that has shipped; add another.
 * Only await requests on `tx`: awaiting anything else lets the browser commit the
 * transaction half done, and the migration never runs again.
 */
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
	async (db, tx) => {
		const outbox = db.createObjectStore('outbox', { keyPath: ['kind', 'id'] });
		db.createObjectStore('meta', { keyPath: 'key' });
		const kinds = ['workouts', 'routines', 'customExercises'] as const;
		const groups = (await Promise.all(
			kinds.map((kind) => tx.objectStore(kind).getAllKeys()),
		)) as string[][];
		const writes: Promise<unknown>[] = [];
		for (let i = 0; i < kinds.length; i++) {
			const kind = kinds[i];
			for (const id of groups[i] ?? []) {
				writes.push(outbox.put({ kind, id, change: crypto.randomUUID() }));
			}
		}
		await Promise.all(writes);
	},
	(db) => {
		for (const name of ['diets', 'days']) db.createObjectStore(name, { keyPath: 'id' });
	},
];
