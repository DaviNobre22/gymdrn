import { type IDBPDatabase, type IDBPTransaction, openDB } from 'idb';
import { MIGRATIONS, type Migration } from './migrations';
import {
	type Changes,
	type Database,
	OPEN,
	type Removals,
	type Seen,
	type Store,
	type Table,
	type Tables,
	type Workout,
	type WorkoutSet,
} from './types';
import {
	assertNoConflict,
	assertValidNumbers,
	newId,
	storesForWrite,
	track,
	writeChanges,
} from './write';

export { newId };

function getErrorName(error: unknown): string | undefined {
	return typeof error === 'object' &&
		error !== null &&
		'name' in error &&
		typeof error.name === 'string'
		? error.name
		: undefined;
}

function abortQuietly(tx: { abort(): void }): void {
	try {
		tx.abort();
	} catch {
		// Already aborting or finished.
	}
}

/** Why a transaction really failed: its requests only say that it was aborted. */
function causeOf(error: unknown, txError: DOMException | null): unknown {
	const aborted = getErrorName(error) === 'AbortError';
	return aborted && txError && txError.name !== 'AbortError' ? txError : error;
}

async function isFinished(
	tx: IDBPTransaction<unknown, Store[], 'readonly'>,
	workoutId: string,
): Promise<boolean> {
	const workout = (await tx.objectStore('workouts').get(workoutId)) as Workout | undefined;
	return workout !== undefined && workout.deletedAt === null && workout.finishedAt !== OPEN;
}

/** The last finished workout that has a done set of the exercise. */
async function lastWorkoutWith(
	tx: IDBPTransaction<unknown, Store[], 'readonly'>,
	exerciseId: string,
): Promise<string | undefined> {
	const range = IDBKeyRange.bound([exerciseId], [exerciseId, []]);
	const checked = new Map<string, boolean>();
	let cursor = await tx.objectStore('sets').index('byExercise').openCursor(range, 'prev');
	while (cursor) {
		const { workoutId, deletedAt, doneAt } = cursor.value as WorkoutSet;
		if (deletedAt === null && doneAt !== null) {
			const finished = checked.get(workoutId) ?? (await isFinished(tx, workoutId));
			if (finished) return workoutId;
			checked.set(workoutId, finished);
		}
		cursor = await cursor.continue();
	}
	return undefined;
}

export async function openDatabase(
	name = 'gymdrn',
	migrations: readonly Migration[] = MIGRATIONS,
): Promise<Database> {
	let closed = false;
	let connection: IDBPDatabase<unknown> | null = null;
	let opening: Promise<IDBPDatabase<unknown>> | null = null;

	function openConnection(): Promise<IDBPDatabase<unknown>> {
		let migrationFailed = false;
		let migrationError: unknown;
		let migrationDone: Promise<void> | undefined;
		let openedDb: IDBPDatabase<unknown> | undefined;

		return openDB(name, migrations.length, {
			upgrade(upgradeDb, oldVersion, _newVersion, tx) {
				// Prevent unhandled rejection on tx.done if a migration aborts the upgrade.
				tx.done.catch(() => {});
				migrationDone = (async () => {
					for (let version = oldVersion; version < migrations.length; version++) {
						const migrate = migrations[version];
						if (migrate) await migrate(upgradeDb, tx);
					}
				})().catch((error: unknown) => {
					migrationFailed = true;
					migrationError = error;
					abortQuietly(tx);
				});
			},
			blocked(currentVersion, blockedVersion) {
				// biome-ignore lint/suspicious/noConsole: the only trace of an upgrade another tab holds up
				console.warn(
					`Database "${name}" upgrade from v${currentVersion} to v${blockedVersion} is blocked by another open tab.`,
				);
			},
			blocking() {
				if (openedDb) {
					if (connection === openedDb) connection = null;
					openedDb.close();
				}
			},
			terminated() {
				if (openedDb && connection === openedDb) connection = null;
			},
		}).then(
			async (db) => {
				openedDb = db;
				if (migrationDone !== undefined) await migrationDone;
				if (migrationFailed) {
					db.close();
					throw migrationError;
				}
				return db;
			},
			async (error: unknown) => {
				if (migrationDone !== undefined) await migrationDone;
				if (migrationFailed) throw migrationError;
				throw error;
			},
		);
	}

	async function getConnection(): Promise<IDBPDatabase<unknown>> {
		if (closed) throw new Error('Database is closed');
		if (connection) return connection;
		if (!opening) {
			opening = openConnection().then(
				(db) => {
					opening = null;
					if (closed) {
						db.close();
						throw new Error('Database is closed');
					}
					connection = db;
					return db;
				},
				(error: unknown) => {
					opening = null;
					throw error;
				},
			);
		}
		return opening;
	}

	function dropConnection(db: IDBPDatabase<unknown>): void {
		if (connection !== db) return;
		connection = null;
		try {
			db.close();
		} catch {
			// Already closed or closing.
		}
	}

	function begin<M extends IDBTransactionMode>(
		db: IDBPDatabase<unknown>,
		stores: Store[],
		mode: M,
		options?: IDBTransactionOptions,
	): IDBPTransaction<unknown, Store[], M> {
		try {
			return db.transaction(stores, mode, options) as IDBPTransaction<unknown, Store[], M>;
		} catch (error) {
			if (getErrorName(error) === 'UnknownError') dropConnection(db);
			throw error;
		}
	}

	async function openTransaction<M extends IDBTransactionMode>(
		stores: Store[],
		mode: M,
		options?: IDBTransactionOptions,
	): Promise<{ db: IDBPDatabase<unknown>; tx: IDBPTransaction<unknown, Store[], M> }> {
		const db = await getConnection();
		try {
			return { db, tx: begin(db, stores, mode, options) };
		} catch (error) {
			if (closed || getErrorName(error) !== 'InvalidStateError') throw error;
			dropConnection(db);
		}
		const fresh = await getConnection();
		return { db: fresh, tx: begin(fresh, stores, mode, options) };
	}

	async function withTransaction<M extends 'readonly' | 'readwrite', T>(
		stores: Store[],
		mode: M,
		options: IDBTransactionOptions | undefined,
		run: (tx: IDBPTransaction<unknown, Store[], M>, done: Promise<void>) => Promise<T>,
	): Promise<T> {
		const { db, tx } = await openTransaction(stores, mode, options);
		const done = track(tx.done);
		try {
			return await run(tx, done);
		} catch (error) {
			const txError = tx.error;
			if (tx.mode === 'readwrite') {
				abortQuietly(tx);
				await done.catch(() => {});
			}
			const cause = causeOf(error, txError ?? tx.error);
			if (getErrorName(cause) === 'UnknownError') dropConnection(db);
			throw cause;
		}
	}

	connection = await openConnection();

	const database: Database = {
		onSaved: null,
		transact: withTransaction,

		async save(put: Changes, remove: Removals = {}, seen?: Seen): Promise<number | undefined> {
			if (closed) throw new Error('Database is closed');
			const putCopy = structuredClone(put);
			const removeCopy = structuredClone(remove);
			assertValidNumbers(putCopy);
			assertNoConflict(putCopy, removeCopy);
			const stores: Store[] = storesForWrite(putCopy, removeCopy);
			const seenTable = seen?.table ?? 'workouts';
			if (seen) stores.push(seenTable);
			if (stores.length === 0) return;
			if (putCopy.workouts?.length) stores.push('sets');
			stores.push('outbox');

			const result = await withTransaction(
				[...new Set(stores)],
				'readwrite',
				{ durability: 'strict' },
				(tx, done) => writeChanges(tx, done, putCopy, removeCopy, seen),
			);
			database.onSaved?.();
			return result;
		},

		get<K extends Table>(table: K, id: string): Promise<Tables[K] | undefined> {
			return withTransaction([table], 'readonly', undefined, async (tx) => {
				const row = (await tx.objectStore(table).get(id)) as Tables[K] | undefined;
				return row && row.deletedAt === null ? row : undefined;
			});
		},

		list<K extends 'routines' | 'customExercises'>(table: K): Promise<Tables[K][]> {
			return withTransaction([table], 'readonly', undefined, async (tx) => {
				const indexName = table === 'routines' ? 'byOrder' : 'byName';
				const rows = (await tx.objectStore(table).index(indexName).getAll()) as Tables[K][];
				return rows.filter((row) => row.deletedAt === null);
			});
		},

		openWorkout(): Promise<Workout | undefined> {
			return withTransaction(['workouts'], 'readonly', undefined, async (tx) => {
				const rows = (await tx
					.objectStore('workouts')
					.index('byFinished')
					.getAll(OPEN)) as Workout[];
				let latest: Workout | undefined;
				for (const row of rows) {
					if (row.deletedAt !== null) continue;
					if (!latest || row.startedAt > latest.startedAt) latest = row;
				}
				return latest;
			});
		},

		setsOf(workoutId: string): Promise<WorkoutSet[]> {
			return withTransaction(['sets'], 'readonly', undefined, async (tx) => {
				const rows = (await tx
					.objectStore('sets')
					.index('byWorkout')
					.getAll(workoutId)) as WorkoutSet[];
				return rows.filter((row) => row.deletedAt === null).sort((a, b) => a.order - b.order);
			});
		},

		lastSets(exerciseId: string): Promise<WorkoutSet[]> {
			return withTransaction(['sets', 'workouts'], 'readonly', undefined, async (tx) => {
				const workoutId = await lastWorkoutWith(tx, exerciseId);
				if (!workoutId) return [];
				const rows = (await tx
					.objectStore('sets')
					.index('byWorkout')
					.getAll(workoutId)) as WorkoutSet[];
				return rows
					.filter(
						(row) => row.deletedAt === null && row.exerciseId === exerciseId && row.doneAt !== null,
					)
					.sort((a, b) => a.order - b.order);
			});
		},

		finishedWorkouts(): Promise<Workout[]> {
			return withTransaction(['workouts'], 'readonly', undefined, async (tx) => {
				const range = IDBKeyRange.lowerBound(OPEN, true);
				const rows = (await tx
					.objectStore('workouts')
					.index('byFinished')
					.getAll(range)) as Workout[];
				return rows.filter((row) => row.deletedAt === null).reverse();
			});
		},

		doneSets(exerciseId: string): Promise<WorkoutSet[]> {
			return withTransaction(['sets'], 'readonly', undefined, async (tx) => {
				const range = IDBKeyRange.bound([exerciseId], [exerciseId, []]);
				const rows = (await tx
					.objectStore('sets')
					.index('byExercise')
					.getAll(range)) as WorkoutSet[];
				return rows.filter((row) => row.deletedAt === null && row.doneAt !== null);
			});
		},

		close(): void {
			closed = true;
			connection?.close();
			connection = null;
		},
	};
	return database;
}
