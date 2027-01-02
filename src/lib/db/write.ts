import type { IDBPTransaction } from 'idb';
import type {
	Changes,
	Removals,
	Routine,
	Seen,
	Stamps,
	Store,
	Table,
	Tables,
	Workout,
	WorkoutSet,
} from './types';

const TABLES: readonly Table[] = ['workouts', 'sets', 'routines', 'customExercises'];

/** An id made on the phone, unique across phones. */
export function newId(): string {
	return crypto.randomUUID();
}

/** Prevents unhandled rejections on requests aborted when a write fails. */
export function track<T>(promise: Promise<T>): Promise<T> {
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

export function assertValidNumbers(put: Changes): void {
	const numbers = [
		...(put.workouts ?? []).flatMap((w) => [w.startedAt, w.finishedAt]),
		...(put.sets ?? []).flatMap((s) => [s.weight, s.reps, s.seconds, s.order, s.doneAt]),
	];
	if (numbers.some((value) => value !== null && !Number.isFinite(value))) {
		throw new Error('Invalid number');
	}
}

export function assertNoConflict(put: Changes, remove: Removals): void {
	for (const table of TABLES) {
		const removed = new Set(remove[table]);
		const both = put[table]?.find((record) => removed.has(record.id));
		if (both) throw new Error(`Cannot both put and remove ${table} record ${both.id}`);
	}
	const removedWorkouts = new Set(remove.workouts);
	const orphan = put.sets?.find((set) => removedWorkouts.has(set.workoutId));
	if (orphan) {
		throw new Error(`Cannot put set ${orphan.id} while removing workout ${orphan.workoutId}`);
	}
}

export function storesForWrite(put: Changes, remove: Removals): Table[] {
	const stores = new Set<Table>();
	for (const table of TABLES) {
		if (put[table]?.length || remove[table]?.length) stores.add(table);
	}
	if (remove.workouts?.length) stores.add('sets');
	if (put.sets?.length) stores.add('workouts');
	return [...stores];
}

/** One `save()` under way. Only await requests on `tx`, or the browser commits it half done. */
interface Write {
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>;
	put: Changes;
	remove: Removals;
	seen: Seen | undefined;
	now: number;
	/** Every write asked for so far. They all have to succeed. */
	writes: Promise<unknown>[];
	/** The documents to send: a set goes with its workout. */
	dirty: Map<string, [kind: string, id: string]>;
}

function write(job: Write, table: Table, row: object): void {
	job.writes.push(track(job.tx.objectStore(table).put(row)));
}

function markDirty(job: Write, table: Table, row: { id: string }): void {
	const [kind, id] =
		table === 'sets' ? ['workouts', (row as WorkoutSet).workoutId] : [table, row.id];
	job.dirty.set(`${kind}\0${id}`, [kind, id]);
}

/** The workout as it is now, when the write is based on one. */
async function readSeen({ tx, seen }: Write): Promise<Workout | undefined> {
	if (!seen) return undefined;
	const row = (await tx.objectStore(seen.table ?? 'workouts').get(seen.id)) as Workout | undefined;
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
	return seen.table ? undefined : row;
}

async function assertWorkoutsNotRemoved({ tx, put }: Write): Promise<void> {
	if (!put.sets?.length) return;
	const restored = new Set(put.workouts?.map(({ id }) => id));
	const ids = new Set(put.sets.map(({ workoutId }) => workoutId).filter((id) => !restored.has(id)));
	const store = tx.objectStore('workouts');
	const rows = (await Promise.all([...ids].map((id) => track(store.get(id))))) as (
		| Workout
		| undefined
	)[];
	const removed = rows.find((row) => row && row.deletedAt !== null);
	if (removed) throw new Error(`Cannot put set into removed workout ${removed.id}`);
}

function stampOrder(job: Write, row: Routine, old: Routine | undefined): void {
	const orderedAt = old && (old.orderedAt ?? old.updatedAt);
	if (old && job.seen?.table) row.order = old.order;
	row.orderedAt = old?.order === row.order ? orderedAt : nextUpdatedAt(job.now, orderedAt);
}

function stampName(job: Write, row: Workout, old: Workout | undefined): void {
	const at = old && namedAt(old);
	row.namedAt = old?.name === row.name ? at : nextUpdatedAt(job.now, at);
}

/** Says which of the records were removed before. */
async function putRecords(job: Write, table: Table): Promise<string[]> {
	const records = job.put[table];
	if (!records?.length) return [];
	const store = job.tx.objectStore(table);
	const previous = (await Promise.all(records.map(({ id }) => track(store.get(id))))) as (
		| (Tables[Table] & Stamps)
		| undefined
	)[];
	const written = new Map<string, number>();
	const restored: string[] = [];

	for (const [i, record] of records.entries()) {
		const old = previous[i];
		const updatedAt = nextUpdatedAt(job.now, written.get(record.id) ?? old?.updatedAt);
		written.set(record.id, updatedAt);
		const received = (old as Routine | undefined)?.received;
		const next = { ...record, updatedAt, deletedAt: null, ...(received && { received }) };
		if (table === 'routines') stampOrder(job, next as Routine, old as Routine | undefined);
		if (table === 'workouts') stampName(job, next as Workout, old as Workout | undefined);
		write(job, table, next);
		markDirty(job, table, record);
		if (old && old.deletedAt !== null) restored.push(record.id);
	}
	return restored;
}

/** Says when each record it removed was removed. */
async function removeRecords(job: Write, table: Table): Promise<Map<string, number>> {
	const removed = new Map<string, number>();
	const ids = [...new Set(job.remove[table])];
	if (ids.length === 0) return removed;
	const store = job.tx.objectStore(table);
	const rows = (await Promise.all(ids.map((id) => track(store.get(id))))) as (
		| (Tables[Table] & Stamps)
		| undefined
	)[];

	for (const row of rows) {
		if (!row || row.deletedAt !== null) continue;
		const updatedAt = nextUpdatedAt(job.now, row.updatedAt);
		const next = { ...row, updatedAt, deletedAt: updatedAt };
		if (table === 'workouts') (next as Workout).namedAt = namedAt(row as Workout);
		if (table === 'routines') {
			(next as Routine).orderedAt = (row as Routine).orderedAt ?? row.updatedAt;
			delete (next as Routine).agent;
		}
		write(job, table, next);
		markDirty(job, table, row);
		removed.set(row.id, updatedAt);
	}
	return removed;
}

async function setsOfWorkouts({ tx }: Write, ids: Iterable<string>): Promise<WorkoutSet[]> {
	const byWorkout = tx.objectStore('sets').index('byWorkout');
	const groups = await Promise.all([...ids].map((id) => track(byWorkout.getAll(id))));
	return groups.flat() as WorkoutSet[];
}

/** Brings back the sets that were removed with their workout. */
async function restoreSets(job: Write, workoutIds: string[]): Promise<void> {
	if (workoutIds.length === 0) return;
	const ownChange = new Set([
		...(job.put.sets ?? []).map(({ id }) => id),
		...(job.remove.sets ?? []),
	]);
	for (const set of await setsOfWorkouts(job, workoutIds)) {
		if (!set.withWorkout || ownChange.has(set.id)) continue;
		const { withWorkout: _, ...rest } = set;
		write(job, 'sets', { ...rest, deletedAt: null });
	}
}

async function removeSets(job: Write, workouts: Map<string, number>): Promise<void> {
	if (workouts.size === 0) return;
	const ownChange = new Set(job.remove.sets);
	for (const set of await setsOfWorkouts(job, workouts.keys())) {
		if (set.deletedAt !== null || ownChange.has(set.id)) continue;
		const deletedAt = workouts.get(set.workoutId) ?? job.now;
		write(job, 'sets', { ...set, deletedAt, withWorkout: true });
	}
}

/** Moves the time of the workout the write is based on, if the write didn't, and says the new one. */
function touchSeen(job: Write, base: Workout | undefined): number | undefined {
	if (!base) return undefined;
	// The same time that writing or removing the workout gives it.
	const updatedAt = nextUpdatedAt(job.now, base.updatedAt);
	const written =
		job.put.workouts?.some(({ id }) => id === base.id) || job.remove.workouts?.includes(base.id);
	if (!written) {
		write(job, 'workouts', { ...base, updatedAt, namedAt: namedAt(base) });
		markDirty(job, 'workouts', base);
	}
	return updatedAt;
}

/** What `Database.save` does inside its transaction. */
export async function writeChanges(
	tx: Write['tx'],
	done: Promise<void>,
	put: Changes,
	remove: Removals,
	seen: Seen | undefined,
): Promise<number | undefined> {
	const job: Write = { tx, put, remove, seen, now: 0, writes: [], dirty: new Map() };
	const base = await readSeen(job);
	await assertWorkoutsNotRemoved(job);
	job.now = Date.now();

	let restoredWorkouts: string[] = [];
	for (const table of TABLES) {
		const restored = await putRecords(job, table);
		if (table === 'workouts') restoredWorkouts = restored;
	}
	let removedWorkouts = new Map<string, number>();
	for (const table of TABLES) {
		const removed = await removeRecords(job, table);
		if (table === 'workouts') removedWorkouts = removed;
	}
	await restoreSets(job, restoredWorkouts);
	await removeSets(job, removedWorkouts);
	const updatedAt = touchSeen(job, base);

	const outbox = tx.objectStore('outbox');
	for (const [kind, id] of job.dirty.values()) {
		job.writes.push(track(outbox.put({ kind, id, change: newId() })));
	}
	await Promise.all(job.writes);
	await done;
	return updatedAt;
}
