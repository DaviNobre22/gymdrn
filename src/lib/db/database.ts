import { type IDBPDatabase, type IDBPTransaction, openDB } from 'idb';
import { MIGRATIONS, type Migration } from './migrations';
import {
	type Changes,
	type Database,
	OPEN,
	type Removals,
	type Routine,
	type Seen,
	type Stamps,
	type Store,
	type Table,
	type Tables,
	type Workout,
	type WorkoutSet,
} from './types';

const TABLES: readonly Table[] = ['workouts', 'sets', 'routines', 'customExercises'];

/** An id made on the phone, unique across phones. */
export function newId(): string {
	return crypto.randomUUID();
}

function getErrorName(error: unknown): string | undefined {
	return typeof error === 'object' &&
		error !== null &&
		'name' in error &&
		typeof error.name === 'string'
		? error.name
		: undefined;
}

/** Prevents unhandled rejections on requests aborted when a write fails. */
function track<T>(promise: Promise<T>): Promise<T> {
	promise.catch(() => {});
	return promise;
}

function nextUpdatedAt(now: number, previous: number | undefined): number {
	return previous === undefined ? now : Math.max(now, previous + 1);
}

/** Workouts saved before sync existed have none. */
function namedAt(workout: Workout): number {
	return workout.namedAt ?? workout.updatedAt;
}

function assertValidNumbers(put: Changes): void {
	const numbers = [
		...(put.workouts ?? []).flatMap((w) => [w.startedAt, w.finishedAt]),
		...(put.sets ?? []).flatMap((s) => [s.weight, s.reps, s.seconds, s.order, s.doneAt]),
	];
	if (numbers.some((value) => value !== null && !Number.isFinite(value))) {
		throw new Error('Invalid number');
	}
}

function assertNoConflict(put: Changes, remove: Removals): void {
	for (const table of TABLES) {
		const removed = remove[table];
		const added = put[table];
		if (!removed?.length || !added?.length) continue;
		const putIds = new Set(added.map((record) => record.id));
		for (const id of removed) {
			if (putIds.has(id)) {
				throw new Error(`Cannot both put and remove ${table} record ${id}`);
			}
		}
	}
	if (put.sets?.length && remove.workouts?.length) {
		const removedWorkouts = new Set(remove.workouts);
		for (const set of put.sets) {
			if (removedWorkouts.has(set.workoutId)) {
				throw new Error(`Cannot put set ${set.id} while removing workout ${set.workoutId}`);
			}
		}
	}
}

function storesForWrite(put: Changes, remove: Removals): Table[] {
	const stores = new Set<Table>();
	for (const table of TABLES) {
		if (put[table]?.length || remove[table]?.length) stores.add(table);
	}
	if (remove.workouts?.length) stores.add('sets');
	if (put.sets?.length) stores.add('workouts');
	return [...stores];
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
					try {
						tx.abort();
					} catch {
						// Already aborting or finished.
					}
				});
			},
			blocked(currentVersion, blockedVersion) {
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
				if (migrationDone) await migrationDone;
				if (migrationFailed) {
					db.close();
					throw migrationError;
				}
				return db;
			},
			async (error: unknown) => {
				if (migrationDone) await migrationDone;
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

	async function openTransaction<M extends IDBTransactionMode>(
		stores: Store[],
		mode: M,
		options?: IDBTransactionOptions,
	): Promise<{ db: IDBPDatabase<unknown>; tx: IDBPTransaction<unknown, Store[], M> }> {
		const db = await getConnection();
		try {
			const tx = db.transaction(stores, mode, options) as IDBPTransaction<unknown, Store[], M>;
			return { db, tx };
		} catch (error) {
			if (closed || getErrorName(error) !== 'InvalidStateError') {
				if (getErrorName(error) === 'UnknownError') dropConnection(db);
				throw error;
			}
			dropConnection(db);
			const fresh = await getConnection();
			try {
				const tx = fresh.transaction(stores, mode, options) as IDBPTransaction<unknown, Store[], M>;
				return { db: fresh, tx };
			} catch (retryError) {
				if (getErrorName(retryError) === 'UnknownError') dropConnection(fresh);
				throw retryError;
			}
		}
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
				try {
					tx.abort();
				} catch {
					// Already aborting or finished.
				}
				await done.catch(() => {});
			}
			const specificError = txError ?? tx.error;
			const cause =
				getErrorName(error) === 'AbortError' && specificError && specificError.name !== 'AbortError'
					? specificError
					: error;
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
				async (tx, done) => {
					let base: Workout | undefined;
					if (seen) {
						const row = (await tx.objectStore(seenTable).get(seen.id)) as Workout | undefined;
						if (
							!row ||
							row.deletedAt !== null ||
							row.updatedAt !== seen.updatedAt ||
							row.received !== seen.received
						) {
							const error = new Error(`${seen.id} changed since it was read`);
							error.name = 'StaleError';
							throw error;
						}
						if (!seen.table) base = row;
					}

					if (putCopy.sets?.length) {
						const restoredWorkouts = new Set(putCopy.workouts?.map((w) => w.id));
						const checkIds = new Set<string>();
						for (const set of putCopy.sets) {
							if (!restoredWorkouts.has(set.workoutId)) checkIds.add(set.workoutId);
						}
						if (checkIds.size > 0) {
							const workoutStore = tx.objectStore('workouts');
							const ids = [...checkIds];
							const rows = (await Promise.all(ids.map((id) => track(workoutStore.get(id))))) as (
								| Workout
								| undefined
							)[];
							for (let i = 0; i < rows.length; i++) {
								const row = rows[i];
								if (row && row.deletedAt !== null) {
									throw new Error(`Cannot put set into removed workout ${ids[i]}`);
								}
							}
						}
					}

					const now = Date.now();
					const writes: Promise<unknown>[] = [];
					const dirty = new Map<string, [string, string]>();
					const mark = (kind: Exclude<Table, 'sets'>, id: string) => {
						dirty.set(`${kind}\0${id}`, [kind, id]);
					};
					const restoredWorkoutIds: string[] = [];
					const savedSetIds = new Set(putCopy.sets?.map((s) => s.id));

					for (const table of TABLES) {
						const records = putCopy[table];
						if (!records?.length) continue;
						const store = tx.objectStore(table);
						const previous = (await Promise.all(
							records.map((record) => track(store.get(record.id))),
						)) as (Stamps | undefined)[];
						const seenIds = new Map<string, number>();

						for (let i = 0; i < records.length; i++) {
							const record = records[i];
							if (!record) continue;
							const prev = previous[i];
							const prevUpdatedAt = seenIds.get(record.id) ?? prev?.updatedAt;
							const updatedAt = nextUpdatedAt(now, prevUpdatedAt);
							seenIds.set(record.id, updatedAt);
							const received = (prev as Routine | undefined)?.received;
							const next = { ...record, updatedAt, deletedAt: null, ...(received && { received }) };
							if (table === 'routines') {
								const [row, old] = [next as Routine, prev as Routine | undefined];
								const orderedAt = old && (old.orderedAt ?? old.updatedAt);
								if (old && seen?.table) row.order = old.order;
								row.orderedAt =
									old?.order === row.order ? orderedAt : nextUpdatedAt(now, orderedAt);
							} else if (table === 'workouts') {
								const [row, old] = [next as Workout, prev as Workout | undefined];
								const at = old && namedAt(old);
								row.namedAt = old?.name === row.name ? at : nextUpdatedAt(now, at);
							}
							writes.push(track(store.put(next)));
							if (table === 'sets') mark('workouts', (record as WorkoutSet).workoutId);
							else mark(table, record.id);
							if (table === 'workouts' && prev && prev.deletedAt !== null) {
								restoredWorkoutIds.push(record.id);
							}
						}
					}

					const removedWorkouts = new Map<string, number>();
					const removedSetIds = new Set(removeCopy.sets);

					for (const table of TABLES) {
						const ids = removeCopy[table];
						if (!ids?.length) continue;
						const uniqueIds = [...new Set(ids)];
						const store = tx.objectStore(table);
						const previous = (await Promise.all(uniqueIds.map((id) => track(store.get(id))))) as (
							| (Tables[Table] & Stamps)
							| undefined
						)[];

						for (let i = 0; i < uniqueIds.length; i++) {
							const id = uniqueIds[i];
							const row = previous[i];
							if (!id || !row || row.deletedAt !== null) continue;
							const updatedAt = nextUpdatedAt(now, row.updatedAt);
							const next = { ...row, updatedAt, deletedAt: updatedAt };
							if (table === 'workouts') (next as Workout).namedAt = namedAt(row as Workout);
							if (table === 'routines') {
								(next as Routine).orderedAt = (row as Routine).orderedAt ?? row.updatedAt;
							}
							writes.push(track(store.put(next)));
							if (table === 'sets') mark('workouts', (row as WorkoutSet).workoutId);
							else mark(table, id);
							if (table === 'workouts') removedWorkouts.set(id, updatedAt);
						}
					}

					if (restoredWorkoutIds.length > 0 || removedWorkouts.size > 0) {
						const setsStore = tx.objectStore('sets');
						const byWorkout = setsStore.index('byWorkout');
						const restoreGroups = (await Promise.all(
							restoredWorkoutIds.map((id) => track(byWorkout.getAll(id))),
						)) as WorkoutSet[][];
						for (const group of restoreGroups) {
							for (const set of group) {
								if (!set.withWorkout || savedSetIds.has(set.id) || removedSetIds.has(set.id)) {
									continue;
								}
								const { withWorkout: _, ...rest } = set;
								writes.push(track(setsStore.put({ ...rest, deletedAt: null })));
							}
						}

						const removeEntries = [...removedWorkouts.entries()];
						const removeGroups = (await Promise.all(
							removeEntries.map(([id]) => track(byWorkout.getAll(id))),
						)) as WorkoutSet[][];
						for (let i = 0; i < removeEntries.length; i++) {
							const deletedAt = removeEntries[i]?.[1] ?? now;
							for (const set of removeGroups[i] ?? []) {
								if (set.deletedAt !== null || removedSetIds.has(set.id)) continue;
								removedSetIds.add(set.id);
								writes.push(track(setsStore.put({ ...set, deletedAt, withWorkout: true })));
							}
						}
					}

					// The same time that writing or removing the workout above gives it.
					const updatedAt = base && nextUpdatedAt(now, base.updatedAt);
					const written =
						putCopy.workouts?.some(({ id }) => id === base?.id) ||
						removeCopy.workouts?.includes(base?.id ?? '');
					if (base && updatedAt !== undefined && !written) {
						const next = { ...base, updatedAt, namedAt: namedAt(base) };
						writes.push(track(tx.objectStore('workouts').put(next)));
						mark('workouts', base.id);
					}

					const outbox = tx.objectStore('outbox');
					for (const [kind, id] of dirty.values()) {
						writes.push(track(outbox.put({ kind, id, change: newId() })));
					}

					await Promise.all(writes);
					await done;
					return updatedAt;
				},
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
				const setsStore = tx.objectStore('sets');
				const workoutsStore = tx.objectStore('workouts');
				const range = IDBKeyRange.bound([exerciseId], [exerciseId, []]);
				const checked = new Map<string, boolean>();
				let targetWorkoutId: string | undefined;

				let cursor = await setsStore.index('byExercise').openCursor(range, 'prev');
				while (cursor) {
					const row = cursor.value as WorkoutSet;
					if (row.deletedAt === null && row.doneAt !== null) {
						let eligible = checked.get(row.workoutId);
						if (eligible === undefined) {
							const workout = (await workoutsStore.get(row.workoutId)) as Workout | undefined;
							eligible =
								workout !== undefined && workout.deletedAt === null && workout.finishedAt !== OPEN;
							checked.set(row.workoutId, eligible);
						}
						if (eligible) {
							targetWorkoutId = row.workoutId;
							break;
						}
					}
					cursor = await cursor.continue();
				}

				if (!targetWorkoutId) return [];
				const rows = (await setsStore.index('byWorkout').getAll(targetWorkoutId)) as WorkoutSet[];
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

		recentExercises(since: number, atLeast: number): Promise<string[][]> {
			return withTransaction(['workouts'], 'readonly', undefined, async (tx) => {
				const byFinished = tx.objectStore('workouts').index('byFinished');
				// One read of many rows: a cursor takes a trip to the database for each.
				const read = async (range: IDBKeyRange) => {
					const rows = (await byFinished.getAll(range)) as Workout[];
					return rows.filter((row) => row.deletedAt === null).reverse();
				};
				const recent = await read(IDBKeyRange.lowerBound(Math.max(since, OPEN + 1)));
				const found =
					recent.length >= atLeast
						? recent
						: (await read(IDBKeyRange.lowerBound(OPEN, true))).slice(0, atLeast);
				return found.map((row) => row.exerciseIds);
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
