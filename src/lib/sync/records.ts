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
			...(routine.agent && { agent: routine.agent }),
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
		...(data.agent && { agent: data.agent }),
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
 * Leaves a live open workout untouched. Counts what an open screen should notice in `received`.
 * Resolves with whether anything changed.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
export async function applyDocument(
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>,
	incoming: SyncDocument,
): Promise<boolean> {
	const writes: Promise<unknown>[] = [];
	let changed = false;

	if (incoming.kind === 'workouts') {
		const id = incoming.data.id;
		const workoutsStore = tx.objectStore('workouts');
		const setsStore = tx.objectStore('sets');
		const [localW, localSets] = (await Promise.all([
			track(workoutsStore.get(id)),
			track(setsStore.index('byWorkout').getAll(id)),
		])) as [Workout | undefined, WorkoutSet[]];

		if (localW && localW.deletedAt === null && localW.finishedAt === OPEN) {
			return false;
		}

		const merged = localW ? merge(toSharedWorkout(localW, localSets), incoming) : incoming;
		if (merged.kind !== 'workouts') return false;
		const next = fromSharedWorkout(merged.data);

		const localById = new Map(localSets.map((set) => [set.id, set]));
		const changedSets: WorkoutSet[] = [];
		for (const set of next.sets) {
			const prev = localById.get(set.id);
			if (!prev || !sameSet(prev, set)) changedSets.push(set);
		}

		const workoutChanged = !localW || !sameWorkout(localW, next.workout);
		const received = localW?.received ?? 0;
		const visible = localW && (changedSets.length > 0 || next.workout.name !== localW.name);
		if (visible) next.workout.received = received + 1;
		else if (received) next.workout.received = received;

		if (workoutChanged || visible) {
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
		if (merged.kind !== 'routines') return false;
		const next = fromSharedRoutine(merged.data);
		if (
			!local ||
			!localDoc ||
			local.deletedAt !== next.deletedAt ||
			!sameDocument(localDoc, merged)
		) {
			// Moving it in the list alone is no edit to an open screen.
			const { order, orderedAt } = merged.data;
			const received = local?.received ?? 0;
			if (
				localDoc?.kind === 'routines' &&
				!sameDocument({ ...localDoc, data: { ...localDoc.data, order, orderedAt } }, merged)
			) {
				next.received = received + 1;
			} else if (received) next.received = received;
			writes.push(track(store.put(next)));
			changed = true;
		}
	} else {
		const store = tx.objectStore('customExercises');
		const local = (await store.get(incoming.data.id)) as CustomExercise | undefined;
		const localDoc = local && toSharedExercise(local);
		const merged = localDoc ? merge(localDoc, incoming) : incoming;
		if (merged.kind !== 'customExercises') return false;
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
	return changed;
}

export async function queueAllDocuments(
	tx: IDBPTransaction<unknown, Store[], 'readwrite'>,
	kinds = DOCUMENT_KINDS,
): Promise<void> {
	const groups = (await Promise.all(
		kinds.map((kind) => track(tx.objectStore(kind).getAllKeys())),
	)) as string[][];
	const outbox = tx.objectStore('outbox');
	const writes: Promise<unknown>[] = [];
	for (let i = 0; i < kinds.length; i++) {
		const kind = kinds[i];
		if (!kind) continue;
		for (const id of groups[i] ?? []) {
			writes.push(track(outbox.put({ kind, id, change: newId() })));
		}
	}
	await Promise.all(writes);
}
