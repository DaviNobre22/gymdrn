import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import type { Kind, Routine, RoutineExercise, Unstamped, WorkoutSet } from '#lib/db/types.ts';
import type { Result } from '#lib/history/past-workout.svelte.ts';
import { agentOf, undoAgentChange } from './agent-undo.ts';
import { DRAFT_ID, DRAFT_KEY, type Draft, readDraft } from './draft.ts';

export type { Result };
export type RoutineStatus = 'loading' | 'failed' | 'missing' | 'ready' | 'deleted';

type RoutineSet = RoutineExercise['sets'][number];
type Numbers = Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>;

type RemovedEntry =
	| {
			kind: 'set';
			exerciseId: string;
			exerciseIndex: number;
			setIndex: number;
			set: RoutineSet;
			removedExercise: boolean;
	  }
	| {
			kind: 'exercise';
			exerciseId: string;
			exerciseIndex: number;
			exercise: RoutineExercise;
	  };

function plainSet(set: RoutineSet): RoutineSet {
	return {
		kind: set.kind,
		weight: set.weight,
		reps: set.reps,
		seconds: set.seconds,
	};
}

function plainExercise(exercise: RoutineExercise): RoutineExercise {
	return {
		exerciseId: exercise.exerciseId,
		sets: exercise.sets.map(plainSet),
	};
}

function plainExercises(exercises: RoutineExercise[]): RoutineExercise[] {
	return exercises.map(plainExercise);
}

function toRoutine(draft: Draft): Routine {
	return {
		id: DRAFT_ID,
		name: draft.name,
		order: 0,
		exercises: draft.exercises,
		updatedAt: draft.updatedAt,
		deletedAt: null,
	};
}

let moveQueue: Promise<unknown> = Promise.resolve();

/** Saves a routine at the end, or replaces the live routine with the same id keeping its order. */
export async function createRoutine(
	id: string,
	name: string,
	exercises: RoutineExercise[],
): Promise<void> {
	const db = await database();
	const [existing, all] = await Promise.all([db.get('routines', id), db.list('routines')]);
	const order = existing
		? existing.order
		: all.reduce((highest, row) => Math.max(highest, row.order), -1) + 1;
	const record: Unstamped<Routine> = {
		id,
		name: name.trim(),
		order,
		exercises: plainExercises(exercises),
	};
	await db.save({ routines: [record] });
}

/** Moves a routine by one place. Only the place changes, so this is no edit to other screens. */
export function moveRoutine(id: string, by: -1 | 1): Promise<Routine[]> {
	const job = moveQueue.then(async (): Promise<Routine[]> => {
		const db = await database();
		let moved = false;
		// Read and written at once, so nothing that arrives in between is written over.
		const result = await db.transact(
			['routines', 'outbox'],
			'readwrite',
			{ durability: 'strict' },
			async (tx, done) => {
				const store = tx.objectStore('routines');
				const rows = (await store.index('byOrder').getAll()) as Routine[];
				const list = rows.filter((row) => row.deletedAt === null);
				const index = list.findIndex((row) => row.id === id);
				const target = index + by;
				const [item] =
					index < 0 || target < 0 || target >= list.length ? [] : list.splice(index, 1);
				if (!item) return list;
				list.splice(target, 0, item);

				const now = Date.now();
				const outbox = tx.objectStore('outbox');
				const writes: Promise<unknown>[] = [];
				const renumbered = list.map((row, order) => {
					if (row.order === order) return row;
					const orderedAt = Math.max(now, (row.orderedAt ?? row.updatedAt) + 1);
					const next: Routine = { ...row, order, orderedAt };
					writes.push(store.put(next));
					writes.push(outbox.put({ kind: 'routines', id: row.id, change: newId() }));
					return next;
				});
				await Promise.all([...writes, done]);
				moved = true;
				return renumbered;
			},
		);
		if (moved) db.onSaved?.();
		return result;
	});
	moveQueue = job.then(
		() => {},
		() => {},
	);
	return job;
}

interface Mutation {
	name?: string;
	exercises?: RoutineExercise[];
	remove?: boolean;
	nextUndo?: RemovedEntry | null;
}

export class RoutineEditor {
	readonly id: string;
	#status = $state<RoutineStatus>('loading');
	#routine = $state.raw<Routine | null>(null);
	#removed = $state.raw<RemovedEntry | null>(null);
	#queue: Promise<unknown> = Promise.resolve();

	constructor(id: string) {
		this.id = id;
	}

	get status(): RoutineStatus {
		return this.#status;
	}

	get routine(): Routine | null {
		return this.#routine;
	}

	get canUndo(): boolean {
		return this.#removed !== null;
	}

	async load(): Promise<void> {
		this.#status = 'loading';
		this.#removed = null;
		try {
			if (this.id === DRAFT_ID) {
				const draft = await readDraft();
				if (!draft) {
					this.#routine = null;
					this.#status = 'missing';
					return;
				}
				this.#routine = toRoutine(draft);
				this.#status = 'ready';
				return;
			}
			const db = await database();
			const row = await db.get('routines', this.id);
			if (!row) {
				this.#routine = null;
				this.#status = 'missing';
				return;
			}
			this.#routine = row;
			this.#status = 'ready';
		} catch {
			this.#routine = null;
			this.#status = 'failed';
		}
	}

	rename(name: string): Promise<Result> {
		const trimmed = name.trim();
		return this.#mutate(() => ({ name: trimmed, nextUndo: null }));
	}

	addExercise(exerciseId: string, kind: Kind, sets: RoutineSet[]): Promise<Result> {
		return this.addExercises([{ exerciseId, kind, sets }]);
	}

	/** Adds them in this order, all or none. One that is there already stays where it is. */
	addExercises(added: { exerciseId: string; kind: Kind; sets: RoutineSet[] }[]): Promise<Result> {
		const incoming = added.map(({ exerciseId, kind, sets }): RoutineExercise => {
			const empty = { kind, weight: null, reps: null, seconds: null };
			return { exerciseId, sets: sets.length > 0 ? sets.map(plainSet) : [empty] };
		});
		return this.#mutate((current) => {
			const here = new Set(current.exercises.map(({ exerciseId }) => exerciseId));
			const fresh = incoming.filter(({ exerciseId }) => !here.has(exerciseId));
			if (fresh.length === 0) return null;
			return { exercises: [...current.exercises, ...fresh], nextUndo: null };
		});
	}

	addSet(exerciseId: string): Promise<Result> {
		return this.#mutate((current) => {
			const index = current.exercises.findIndex((exercise) => exercise.exerciseId === exerciseId);
			const target = current.exercises[index];
			const last = target?.sets.at(-1);
			if (!target || !last) return 'failed';
			const exercises = current.exercises.map((exercise, i) =>
				i === index ? { ...exercise, sets: [...exercise.sets, plainSet(last)] } : exercise,
			);
			return { exercises, nextUndo: null };
		});
	}

	setNumbers(exerciseId: string, index: number, numbers: Numbers): Promise<Result> {
		const plain = { weight: numbers.weight, reps: numbers.reps, seconds: numbers.seconds };
		return this.#mutate((current) => {
			const exIndex = current.exercises.findIndex((exercise) => exercise.exerciseId === exerciseId);
			const target = current.exercises[exIndex];
			const set = target?.sets[index];
			if (!target || !set) return 'failed';
			const sets = target.sets.map((entry, i) =>
				i === index ? { kind: entry.kind, ...plain } : entry,
			);
			const exercises = current.exercises.map((exercise, i) =>
				i === exIndex ? { ...exercise, sets } : exercise,
			);
			// Keep a pending undo so saving an edit restores the Undo option.
			return { exercises, nextUndo: this.#removed };
		});
	}

	setAllNumbers(exerciseId: string, numbers: Numbers): Promise<Result> {
		const plain = { weight: numbers.weight, reps: numbers.reps, seconds: numbers.seconds };
		return this.#mutate((current) => {
			const exIndex = current.exercises.findIndex((exercise) => exercise.exerciseId === exerciseId);
			const target = current.exercises[exIndex];
			if (!target || target.sets.length === 0) return 'failed';
			const sets = target.sets.map((entry) => ({ kind: entry.kind, ...plain }));
			const exercises = current.exercises.map((exercise, i) =>
				i === exIndex ? { ...exercise, sets } : exercise,
			);
			// Keep a pending undo so saving an edit restores the Undo option.
			return { exercises, nextUndo: this.#removed };
		});
	}

	removeSet(exerciseId: string, index: number): Promise<Result> {
		return this.#mutate((current) => {
			const exIndex = current.exercises.findIndex((exercise) => exercise.exerciseId === exerciseId);
			const target = current.exercises[exIndex];
			const removed = target?.sets[index];
			if (!target || !removed) return 'failed';
			const remaining = target.sets.filter((_, i) => i !== index);
			const removedExercise = remaining.length === 0;
			const exercises = removedExercise
				? current.exercises.filter((_, i) => i !== exIndex)
				: current.exercises.map((exercise, i) =>
						i === exIndex ? { ...exercise, sets: remaining } : exercise,
					);
			return {
				exercises,
				nextUndo: {
					kind: 'set',
					exerciseId,
					exerciseIndex: exIndex,
					setIndex: index,
					set: plainSet(removed),
					removedExercise,
				},
			};
		});
	}

	moveExercise(exerciseId: string, by: -1 | 1): Promise<Result> {
		return this.#mutate((current) => {
			const index = current.exercises.findIndex((exercise) => exercise.exerciseId === exerciseId);
			const target = index + by;
			if (index < 0 || target < 0 || target >= current.exercises.length) return null;
			const exercises = [...current.exercises];
			const [moved] = exercises.splice(index, 1);
			if (!moved) return null;
			exercises.splice(target, 0, moved);
			return { exercises, nextUndo: null };
		});
	}

	removeExercise(exerciseId: string): Promise<Result> {
		return this.#mutate((current) => {
			const index = current.exercises.findIndex((exercise) => exercise.exerciseId === exerciseId);
			const target = current.exercises[index];
			if (!target) return 'failed';
			return {
				exercises: current.exercises.filter((_, i) => i !== index),
				nextUndo: {
					kind: 'exercise',
					exerciseId,
					exerciseIndex: index,
					exercise: plainExercise(target),
				},
			};
		});
	}

	undo(): Promise<Result> {
		return this.#mutate((current) => {
			const removed = this.#removed;
			if (!removed) return 'failed';
			const exercises = plainExercises(current.exercises);
			if (removed.kind === 'exercise') {
				if (!exercises.some((exercise) => exercise.exerciseId === removed.exerciseId)) {
					const at = Math.min(Math.max(0, removed.exerciseIndex), exercises.length);
					exercises.splice(at, 0, plainExercise(removed.exercise));
				}
			} else {
				const existing = exercises.find((exercise) => exercise.exerciseId === removed.exerciseId);
				if (existing) {
					const at = Math.min(Math.max(0, removed.setIndex), existing.sets.length);
					existing.sets.splice(at, 0, plainSet(removed.set));
				} else {
					const at = Math.min(Math.max(0, removed.exerciseIndex), exercises.length);
					exercises.splice(at, 0, {
						exerciseId: removed.exerciseId,
						sets: [plainSet(removed.set)],
					});
				}
			}
			return { exercises, nextUndo: null };
		});
	}

	dismissUndo(): void {
		this.#removed = null;
	}

	/** Gives back the person's own last version. A routine they never had goes away. */
	undoAgent(): Promise<Result> {
		const job = this.#queue.then(async (): Promise<Result> => {
			const last = this.#routine;
			if (this.#status !== 'ready' || !last || !agentOf(last)) return 'failed';
			try {
				const { undone, fresh } = await undoAgentChange(await database(), last);
				if (!undone) return this.#changed(fresh);
				this.#routine = undone.deletedAt === null ? undone : null;
				this.#removed = null;
				if (!this.#routine) this.#status = 'deleted';
				return 'saved';
			} catch {
				return 'failed';
			}
		});
		this.#queue = job;
		return job;
	}

	remove(): Promise<Result> {
		return this.#mutate(() => ({ remove: true }));
	}

	finish(): Promise<Result> {
		if (this.id !== DRAFT_ID) return Promise.resolve('failed');
		const job = this.#queue.then(async (): Promise<Result> => {
			try {
				const last = this.#routine;
				if (this.#status !== 'ready' || !last || !last.exercises.length) return 'failed';
				const db = await database();
				let made = false;
				const result = await db.transact(
					['meta', 'routines', 'outbox'],
					'readwrite',
					{ durability: 'strict' },
					async (tx, done) => {
						const meta = tx.objectStore('meta');
						const row = (await meta.get(DRAFT_KEY)) as { key: string; value: Draft } | undefined;
						const fresh = row?.value;
						if (!fresh || fresh.updatedAt !== last.updatedAt) {
							return { kind: 'changed' as const, fresh };
						}
						const store = tx.objectStore('routines');
						const all = (await store.index('byOrder').getAll()) as Routine[];
						const order =
							all.reduce(
								(highest, item) =>
									item.deletedAt === null ? Math.max(highest, item.order) : highest,
								-1,
							) + 1;
						const now = Date.now();
						const routine: Routine = {
							id: fresh.id,
							name: fresh.name,
							order,
							orderedAt: now,
							exercises: plainExercises(fresh.exercises),
							updatedAt: now,
							deletedAt: null,
						};
						const writes = [
							store.put(routine),
							tx.objectStore('outbox').put({ kind: 'routines', id: fresh.id, change: newId() }),
							meta.delete(DRAFT_KEY),
						];
						for (const write of writes) write.catch(() => {});
						await Promise.all([...writes, done]);
						made = true;
						return { kind: 'saved' as const };
					},
				);
				if (result.kind === 'changed') {
					return this.#changed(result.fresh ? toRoutine(result.fresh) : undefined);
				}
				this.#routine = null;
				this.#removed = null;
				this.#status = 'deleted';
				if (made) db.onSaved?.();
				return 'saved';
			} catch {
				return 'failed';
			}
		});
		this.#queue = job.then(
			() => {},
			() => {},
		);
		return job;
	}

	/** Shows what the phone has now instead of writing over it. */
	#changed(fresh: Routine | undefined): Result {
		this.#routine = fresh ?? null;
		this.#removed = null;
		if (!fresh) this.#status = 'missing';
		return 'changed';
	}

	#mutateDraft(
		last: Routine,
		build: (current: Routine) => Mutation | null | 'failed',
	): Promise<Result> {
		return database().then(async (db): Promise<Result> => {
			const result = await db.transact(
				['meta'],
				'readwrite',
				{ durability: 'strict' },
				// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
				async (tx, done) => {
					const store = tx.objectStore('meta');
					const row = (await store.get(DRAFT_KEY)) as { key: string; value: Draft } | undefined;
					const fresh = row?.value;
					if (!fresh || fresh.updatedAt !== last.updatedAt) {
						return { kind: 'changed' as const, fresh };
					}
					const mutation = build(toRoutine(fresh));
					if (mutation === 'failed') return { kind: 'failed' as const };
					if (mutation === null) return { kind: 'noop' as const };
					if (mutation.remove) {
						const del = store.delete(DRAFT_KEY);
						del.catch(() => {});
						await Promise.all([del, done]);
						return { kind: 'removed' as const };
					}
					const next: Draft = {
						id: fresh.id,
						name: mutation.name ?? fresh.name,
						exercises: plainExercises(mutation.exercises ?? fresh.exercises),
						updatedAt: Math.max(Date.now(), fresh.updatedAt + 1),
					};
					const put = store.put({ key: DRAFT_KEY, value: next });
					put.catch(() => {});
					await Promise.all([put, done]);
					return { kind: 'saved' as const, next, nextUndo: mutation.nextUndo ?? null };
				},
			);
			if (result.kind === 'failed') return 'failed';
			if (result.kind === 'noop') return 'saved';
			if (result.kind === 'changed') {
				return this.#changed(result.fresh ? toRoutine(result.fresh) : undefined);
			}
			if (result.kind === 'removed') {
				this.#routine = null;
				this.#removed = null;
				this.#status = 'deleted';
				return 'saved';
			}
			this.#routine = toRoutine(result.next);
			this.#removed = result.nextUndo;
			return 'saved';
		});
	}

	#mutate(build: (current: Routine) => Mutation | null | 'failed'): Promise<Result> {
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
		const job = this.#queue.then(async (): Promise<Result> => {
			let wrote = false;
			try {
				const last = this.#routine;
				if (this.#status !== 'ready' || !last) return 'failed';
				if (this.id === DRAFT_ID) return await this.#mutateDraft(last, build);

				const db = await database();
				const fresh = await db.get('routines', this.id);
				if (fresh?.updatedAt !== last.updatedAt || fresh.received !== last.received) {
					return this.#changed(fresh);
				}
				const { updatedAt, received } = fresh;
				const seen = { id: this.id, updatedAt, received, table: 'routines' } as const;

				const mutation = build(fresh);
				if (mutation === 'failed') return 'failed';
				if (mutation === null) return 'saved';

				if (mutation.remove) {
					await db.save({}, { routines: [this.id] }, seen);
					this.#routine = null;
					this.#removed = null;
					this.#status = 'deleted';
					return 'saved';
				}

				const record: Unstamped<Routine> = {
					id: fresh.id,
					name: mutation.name ?? fresh.name,
					order: fresh.order,
					exercises: plainExercises(mutation.exercises ?? fresh.exercises),
				};
				await db.save({ routines: [record] }, {}, seen);
				wrote = true;
				const saved = await db.get('routines', this.id);
				if (!saved) {
					this.#routine = null;
					this.#removed = null;
					this.#status = 'missing';
					return 'changed';
				}
				this.#routine = saved;
				this.#removed = mutation.nextUndo ?? null;
				return 'saved';
			} catch (error) {
				if (!wrote && error instanceof Error && error.name === 'StaleError') {
					try {
						return this.#changed(await (await database()).get('routines', this.id));
					} catch {
						return 'failed';
					}
				}
				if (!wrote) return 'failed';
				// On the phone, but not read back: the screen says so and can read it again.
				this.#routine = null;
				this.#removed = null;
				this.#status = 'failed';
				return 'saved';
			}
		});
		this.#queue = job.then(
			() => {},
			() => {},
		);
		return job;
	}
}
