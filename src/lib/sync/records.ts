import type { IDBPTransaction } from 'idb';
import { newId } from '../db/database';
import {
	type CustomExercise,
	OPEN,
	type Routine,
	type Store,
	type Workout,
	type WorkoutSet,
} from '../db/types';
import { merge, sameDocument } from './merge';
import type { DocumentKind, SharedSet, SharedWorkout, SyncDocument } from './protocol';

export interface OutboxEntry {
	kind: DocumentKind;
	id: string;
	change: string;
	refused?: true;
}

export interface StoredAccount {
	userId: string;
	name: string;
	isOwner: boolean;
	token: string;
	cursor: number;
}

export const DOCUMENT_KINDS: readonly DocumentKind[] = ['workouts', 'routines', 'customExercises'];

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function track<T>(promise: Promise<T>): Promise<T> {
	promise.catch(() => {});
	return promise;
}

export function isDocumentKind(value: unknown): value is DocumentKind {
	return value === 'workouts' || value === 'routines' || value === 'customExercises';
}

export async function readMeta<T>(
	tx: IDBPTransaction<unknown, Store[], IDBTransactionMode>,
	key: string,
): Promise<T | undefined> {
	const row = (await tx.objectStore('meta').get(key)) as { key: string; value: T } | undefined;
	return row?.value;
}

export function putMeta<T>(
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>,
	key: string,
	value: T,
): Promise<unknown> {
	return track(tx.objectStore('meta').put({ key, value }));
}

export function deleteMeta(
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>,
	key: string,
): Promise<unknown> {
	return track(tx.objectStore('meta').delete(key));
}

export function toSharedSet(set: WorkoutSet): SharedSet {
	return {
		id: set.id,
		exerciseId: set.exerciseId,
		order: set.order,
		kind: set.kind,
		weight: set.weight,
		reps: set.reps,
		seconds: set.seconds,
		doneAt: set.doneAt,
		updatedAt: set.updatedAt,
		deleted: set.deletedAt !== null && !set.withWorkout,
	};
}

export function toSharedWorkout(workout: Workout, sets: WorkoutSet[]): SyncDocument {
	return {
		kind: 'workouts',
		data: {
			id: workout.id,
			name: workout.name,
			startedAt: workout.startedAt,
			finishedAt: workout.finishedAt,
			exerciseIds: workout.exerciseIds,
			updatedAt: workout.updatedAt,
			namedAt: workout.namedAt ?? workout.updatedAt,
			deleted: workout.deletedAt !== null,
			sets: sets.map(toSharedSet).sort(byId),
		},
	};
}

export function toSharedRoutine(routine: Routine): SyncDocument {
	return {
		kind: 'routines',
		data: {
			id: routine.id,
			name: routine.name,
			exercises: routine.exercises,
			updatedAt: routine.updatedAt,
			deleted: routine.deletedAt !== null,
			order: routine.order,
			orderedAt: routine.orderedAt ?? routine.updatedAt,
		},
	};
}

export function toSharedExercise(exercise: CustomExercise): SyncDocument {
	return {
		kind: 'customExercises',
		data: {
			id: exercise.id,
			name: exercise.name,
			kind: exercise.kind,
			equipment: exercise.equipment,
			primaryMuscles: exercise.primaryMuscles,
			secondaryMuscles: exercise.secondaryMuscles,
			notes: exercise.notes,
			updatedAt: exercise.updatedAt,
			deleted: exercise.deletedAt !== null,
		},
	};
}

function fromSharedWorkout(data: SharedWorkout): { workout: Workout; sets: WorkoutSet[] } {
	const deletedAt = data.deleted ? data.updatedAt : null;
	const workout: Workout = {
		id: data.id,
		name: data.name,
		namedAt: data.namedAt,
		startedAt: data.startedAt,
		finishedAt: data.finishedAt,
		exerciseIds: data.exerciseIds,
		updatedAt: data.updatedAt,
		deletedAt,
	};
	const sets: WorkoutSet[] = data.sets.map((set) => {
		const row: WorkoutSet = {
			id: set.id,
			workoutId: data.id,
			exerciseId: set.exerciseId,
			order: set.order,
			kind: set.kind,
			weight: set.weight,
			reps: set.reps,
			seconds: set.seconds,
			doneAt: set.doneAt,
			updatedAt: set.updatedAt,
			deletedAt: set.deleted ? set.updatedAt : deletedAt,
		};
		if (!set.deleted && deletedAt !== null) row.withWorkout = true;
		return row;
	});
	return { workout, sets };
}

function fromSharedRoutine(data: Extract<SyncDocument, { kind: 'routines' }>['data']): Routine {
	return {
		id: data.id,
		name: data.name,
		order: data.order,
		orderedAt: data.orderedAt,
		exercises: data.exercises,
		updatedAt: data.updatedAt,
		deletedAt: data.deleted ? data.updatedAt : null,
	};
}

function fromSharedExercise(
	data: Extract<SyncDocument, { kind: 'customExercises' }>['data'],
): CustomExercise {
	return {
		id: data.id,
		name: data.name,
		kind: data.kind,
		equipment: data.equipment,
		primaryMuscles: data.primaryMuscles,
		secondaryMuscles: data.secondaryMuscles,
		notes: data.notes,
		updatedAt: data.updatedAt,
		deletedAt: data.deleted ? data.updatedAt : null,
	};
}

function sameStringArray(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function sameWorkout(a: Workout, b: Workout): boolean {
	return (
		a.id === b.id &&
		a.name === b.name &&
		a.namedAt === b.namedAt &&
		a.startedAt === b.startedAt &&
		a.finishedAt === b.finishedAt &&
		a.updatedAt === b.updatedAt &&
		a.deletedAt === b.deletedAt &&
		sameStringArray(a.exerciseIds, b.exerciseIds)
	);
}

function sameSet(a: WorkoutSet, b: WorkoutSet): boolean {
	return (
		a.id === b.id &&
		a.workoutId === b.workoutId &&
		a.exerciseId === b.exerciseId &&
		a.order === b.order &&
		a.kind === b.kind &&
		a.weight === b.weight &&
		a.reps === b.reps &&
		a.seconds === b.seconds &&
		a.doneAt === b.doneAt &&
		a.updatedAt === b.updatedAt &&
		a.deletedAt === b.deletedAt &&
		a.withWorkout === b.withWorkout
	);
}

export async function readDocument(
	tx: IDBPTransaction<unknown, Store[], IDBTransactionMode>,
	kind: DocumentKind,
	id: string,
): Promise<
	| { status: 'missing' }
	| { status: 'open-live' }
	| { status: 'open-deleted' }
	| { status: 'ok'; doc: SyncDocument }
> {
	if (kind === 'workouts') {
		const workout = (await tx.objectStore('workouts').get(id)) as Workout | undefined;
		if (!workout) return { status: 'missing' };
		if (workout.finishedAt === OPEN) {
			return workout.deletedAt === null ? { status: 'open-live' } : { status: 'open-deleted' };
		}
		const sets = (await tx.objectStore('sets').index('byWorkout').getAll(id)) as WorkoutSet[];
		return { status: 'ok', doc: toSharedWorkout(workout, sets) };
	}
	if (kind === 'routines') {
		const routine = (await tx.objectStore('routines').get(id)) as Routine | undefined;
		return routine ? { status: 'ok', doc: toSharedRoutine(routine) } : { status: 'missing' };
	}
	const exercise = (await tx.objectStore('customExercises').get(id)) as CustomExercise | undefined;
	return exercise ? { status: 'ok', doc: toSharedExercise(exercise) } : { status: 'missing' };
}

/**
 * Merges an incoming document into the store within an open transaction.
 * Leaves a live open workout untouched. When only sets or the name changed and the workout's
 * own `updatedAt` stays the same, bumps it by 1 and queues it so `seen` notices.
 */
export async function applyDocument(
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>,
	incoming: SyncDocument,
): Promise<{ changed: boolean; bumped: boolean }> {
	const writes: Promise<unknown>[] = [];
	let changed = false;
	let bumped = false;

	if (incoming.kind === 'workouts') {
		const id = incoming.data.id;
		const workoutsStore = tx.objectStore('workouts');
		const setsStore = tx.objectStore('sets');
		const [localW, localSets] = (await Promise.all([
			track(workoutsStore.get(id)),
			track(setsStore.index('byWorkout').getAll(id)),
		])) as [Workout | undefined, WorkoutSet[]];

		if (localW && localW.deletedAt === null && localW.finishedAt === OPEN) {
			return { changed: false, bumped: false };
		}

		const merged = localW ? merge(toSharedWorkout(localW, localSets), incoming) : incoming;
		if (merged.kind !== 'workouts') return { changed: false, bumped: false };
		const next = fromSharedWorkout(merged.data);

		const localById = new Map(localSets.map((set) => [set.id, set]));
		const changedSets: WorkoutSet[] = [];
		for (const set of next.sets) {
			const prev = localById.get(set.id);
			if (!prev || !sameSet(prev, set)) changedSets.push(set);
		}

		const workoutChanged = !localW || !sameWorkout(localW, next.workout);
		// Bump workout updatedAt so a screen holding `seen` notices sets or a name that arrived
		// under the same time, and phones agree.
		if (
			localW &&
			(changedSets.length > 0 || next.workout.name !== localW.name) &&
			next.workout.updatedAt === localW.updatedAt
		) {
			next.workout.updatedAt = localW.updatedAt + 1;
			if (next.workout.deletedAt !== null) {
				next.workout.deletedAt = next.workout.updatedAt;
				for (const set of next.sets) {
					if (!set.withWorkout) continue;
					set.deletedAt = next.workout.deletedAt;
					const prev = localById.get(set.id);
					if (!changedSets.includes(set) && (!prev || !sameSet(prev, set))) changedSets.push(set);
				}
			}
			writes.push(track(tx.objectStore('outbox').put({ kind: 'workouts', id, change: newId() })));
			bumped = true;
		}

		if (workoutChanged || bumped) {
			writes.push(track(workoutsStore.put(next.workout)));
			changed = true;
		}
		for (const set of changedSets) {
			writes.push(track(setsStore.put(set)));
			changed = true;
		}
	} else if (incoming.kind === 'routines') {
		const store = tx.objectStore('routines');
		const local = (await store.get(incoming.data.id)) as Routine | undefined;
		const localDoc = local && toSharedRoutine(local);
		const merged = localDoc ? merge(localDoc, incoming) : incoming;
		if (merged.kind !== 'routines') return { changed: false, bumped: false };
		const next = fromSharedRoutine(merged.data);
		if (
			!local ||
			!localDoc ||
			local.deletedAt !== next.deletedAt ||
			!sameDocument(localDoc, merged)
		) {
			// As for workouts above: an open routine must notice an edit that won with the same time.
			// A move alone is not one.
			const { order, orderedAt } = merged.data;
			if (
				localDoc?.kind === 'routines' &&
				next.deletedAt === null &&
				next.updatedAt === localDoc.data.updatedAt &&
				!sameDocument({ ...localDoc, data: { ...localDoc.data, order, orderedAt } }, merged)
			) {
				next.updatedAt += 1;
				writes.push(
					track(tx.objectStore('outbox').put({ kind: 'routines', id: next.id, change: newId() })),
				);
				bumped = true;
			}
			writes.push(track(store.put(next)));
			changed = true;
		}
	} else {
		const store = tx.objectStore('customExercises');
		const local = (await store.get(incoming.data.id)) as CustomExercise | undefined;
		const localDoc = local && toSharedExercise(local);
		const merged = localDoc ? merge(localDoc, incoming) : incoming;
		if (merged.kind !== 'customExercises') return { changed: false, bumped: false };
		const next = fromSharedExercise(merged.data);
		if (
			!local ||
			!localDoc ||
			local.deletedAt !== next.deletedAt ||
			!sameDocument(localDoc, merged)
		) {
			writes.push(track(store.put(next)));
			changed = true;
		}
	}

	await Promise.all(writes);
	return { changed, bumped };
}

export async function queueAllDocuments(
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>,
): Promise<void> {
	const groups = (await Promise.all(
		DOCUMENT_KINDS.map((kind) => track(tx.objectStore(kind).getAllKeys())),
	)) as string[][];
	const outbox = tx.objectStore('outbox');
	const writes: Promise<unknown>[] = [];
	for (let i = 0; i < DOCUMENT_KINDS.length; i++) {
		const kind = DOCUMENT_KINDS[i];
		if (!kind) continue;
		for (const id of groups[i] ?? []) {
			writes.push(track(outbox.put({ kind, id, change: newId() })));
		}
	}
	await Promise.all(writes);
}
