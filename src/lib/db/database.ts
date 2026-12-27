import { type IDBPDatabase, type IDBPTransaction, openDB } from 'idb';
import { MIGRATIONS, type Migration } from './migrations';
import {
	type Changes,
	type Database,
	OPEN,
	type Removals,
	type Stamps,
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

function isInvalidStateError(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		'name' in error &&
		error.name === 'InvalidStateError'
	);
}

/** Prevents unhandled rejections on requests aborted when a write fails. */
function track<T>(promise: Promise<T>): Promise<T> {
	promise.catch(() => {});
	return promise;
}

function nextUpdatedAt(now: number, previous: number | undefined): number {
	return previous === undefined ? now : Math.max(now, previous + 1);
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
}

function storesForWrite(put: Changes, remove: Removals): Table[] {
	const stores = new Set<Table>();
	for (const table of TABLES) {
		if (put[table]?.length || remove[table]?.length) stores.add(table);
	}
	if (remove.workouts?.length) stores.add('sets');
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

	async function startTransaction<M extends IDBTransactionMode>(
		stores: Table[],
		mode: M,
		options?: IDBTransactionOptions,
	): Promise<IDBPTransaction<unknown, Table[], M>> {
		const db = await getConnection();
		try {
			return db.transaction(stores, mode, options) as IDBPTransaction<unknown, Table[], M>;
		} catch (error) {
			if (closed || !isInvalidStateError(error)) throw error;
			if (connection === db) {
				connection = null;
				try {
					db.close();
				} catch {
					// Already closed or closing.
				}
			}
			const fresh = await getConnection();
			return fresh.transaction(stores, mode, options) as IDBPTransaction<unknown, Table[], M>;
		}
	}

	connection = await openConnection();

	return {
		async save(put: Changes, remove: Removals = {}): Promise<void> {
			if (closed) throw new Error('Database is closed');
			assertNoConflict(put, remove);
			const stores = storesForWrite(put, remove);
			if (stores.length === 0) return;

			const tx = await startTransaction(stores, 'readwrite', { durability: 'strict' });
			const done = track(tx.done);
			const now = Date.now();
			const writes: Promise<unknown>[] = [];

			try {
				for (const table of TABLES) {
					const records = put[table];
					if (!records?.length) continue;
					const store = tx.objectStore(table);
					const previous = (await Promise.all(
						records.map((record) => track(store.get(record.id))),
					)) as (Stamps | undefined)[];
					const seen = new Map<string, number>();

					for (let i = 0; i < records.length; i++) {
						const record = records[i];
						if (!record) continue;
						const prevUpdatedAt = seen.get(record.id) ?? previous[i]?.updatedAt;
						const updatedAt = nextUpdatedAt(now, prevUpdatedAt);
						seen.set(record.id, updatedAt);
						writes.push(track(store.put({ ...record, updatedAt, deletedAt: null })));
					}
				}

				const removedWorkoutIds: string[] = [];
				const removedSetIds = new Set(remove.sets);

				for (const table of TABLES) {
					const ids = remove[table];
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
						writes.push(track(store.put({ ...row, updatedAt, deletedAt: updatedAt })));
						if (table === 'workouts') removedWorkoutIds.push(id);
					}
				}

				if (removedWorkoutIds.length > 0) {
					const setsStore = tx.objectStore('sets');
					const byWorkout = setsStore.index('byWorkout');
					const groups = (await Promise.all(
						removedWorkoutIds.map((id) => track(byWorkout.getAll(id))),
					)) as WorkoutSet[][];

					for (const group of groups) {
						for (const set of group) {
							if (set.deletedAt !== null || removedSetIds.has(set.id)) continue;
							removedSetIds.add(set.id);
							const updatedAt = nextUpdatedAt(now, set.updatedAt);
							writes.push(track(setsStore.put({ ...set, updatedAt, deletedAt: updatedAt })));
						}
					}
				}

				await Promise.all(writes);
				await done;
			} catch (error) {
				try {
					tx.abort();
				} catch {
					// Already aborting or finished.
				}
				await done.catch(() => {});
				throw error;
			}
		},

		async get<K extends Table>(table: K, id: string): Promise<Tables[K] | undefined> {
			const tx = await startTransaction([table], 'readonly');
			track(tx.done);
			const row = (await tx.objectStore(table).get(id)) as Tables[K] | undefined;
			return row && row.deletedAt === null ? row : undefined;
		},

		async list<K extends 'routines' | 'customExercises'>(table: K): Promise<Tables[K][]> {
			const tx = await startTransaction([table], 'readonly');
			track(tx.done);
			const indexName = table === 'routines' ? 'byOrder' : 'byName';
			const rows = (await tx.objectStore(table).index(indexName).getAll()) as Tables[K][];
			return rows.filter((row) => row.deletedAt === null);
		},

		async openWorkout(): Promise<Workout | undefined> {
			const tx = await startTransaction(['workouts'], 'readonly');
			track(tx.done);
			const rows = (await tx.objectStore('workouts').index('byFinished').getAll(OPEN)) as Workout[];
			let latest: Workout | undefined;
			for (const row of rows) {
				if (row.deletedAt !== null) continue;
				if (!latest || row.startedAt > latest.startedAt) latest = row;
			}
			return latest;
		},

		async setsOf(workoutId: string): Promise<WorkoutSet[]> {
			const tx = await startTransaction(['sets'], 'readonly');
			track(tx.done);
			const rows = (await tx
				.objectStore('sets')
				.index('byWorkout')
				.getAll(workoutId)) as WorkoutSet[];
			return rows.filter((row) => row.deletedAt === null).sort((a, b) => a.order - b.order);
		},

		close(): void {
			closed = true;
			connection?.close();
			connection = null;
		},
	};
}
