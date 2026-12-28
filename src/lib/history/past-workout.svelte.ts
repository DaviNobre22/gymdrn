import { database } from '#lib/db/index.ts';
import { OPEN, type Unstamped, type Workout, type WorkoutSet } from '#lib/db/types.ts';

export type Result = 'saved' | 'failed' | 'changed';
export type PastWorkoutStatus = 'loading' | 'failed' | 'missing' | 'ready' | 'deleted';

interface RemovedEntry {
	set: WorkoutSet;
	exerciseIndex: number;
	removedExercise: boolean;
}

function unstampWorkout(workout: Workout): Unstamped<Workout> {
	return {
		id: workout.id,
		name: workout.name,
		startedAt: workout.startedAt,
		finishedAt: workout.finishedAt,
		exerciseIds: [...workout.exerciseIds],
	};
}

function unstampSet(set: WorkoutSet): Unstamped<WorkoutSet> {
	return {
		id: set.id,
		workoutId: set.workoutId,
		exerciseId: set.exerciseId,
		order: set.order,
		kind: set.kind,
		weight: set.weight,
		reps: set.reps,
		seconds: set.seconds,
		doneAt: set.doneAt,
	};
}

function isStale(error: unknown): boolean {
	return error instanceof Error && error.name === 'StaleError';
}

export class PastWorkout {
	readonly id: string;
	#status = $state<PastWorkoutStatus>('loading');
	#workout = $state.raw<Workout | null>(null);
	#sets = $state.raw<WorkoutSet[]>([]);
	#removed = $state.raw<RemovedEntry | null>(null);
	#queue: Promise<unknown> = Promise.resolve();

	constructor(id: string) {
		this.id = id;
	}

	get status(): PastWorkoutStatus {
		return this.#status;
	}

	get workout(): Workout | null {
		return this.#workout;
	}

	get exercises(): { exerciseId: string; sets: WorkoutSet[] }[] {
		const workout = this.#workout;
		if (!workout) return [];

		const grouped = new Map<string, WorkoutSet[]>();
		for (const set of this.#sets) {
			let list = grouped.get(set.exerciseId);
			if (!list) {
				list = [];
				grouped.set(set.exerciseId, list);
			}
			list.push(set);
		}
		for (const list of grouped.values()) list.sort((a, b) => a.order - b.order);

		const result: { exerciseId: string; sets: WorkoutSet[] }[] = [];
		const listed = new Set<string>();
		for (const exerciseId of workout.exerciseIds) {
			listed.add(exerciseId);
			const list = grouped.get(exerciseId);
			if (list && list.length > 0) result.push({ exerciseId, sets: list });
		}
		for (const [exerciseId, list] of grouped) {
			if (!listed.has(exerciseId) && list.length > 0) result.push({ exerciseId, sets: list });
		}
		return result;
	}

	get canUndo(): boolean {
		return this.#removed !== null;
	}

	async load(): Promise<void> {
		this.#status = 'loading';
		this.#removed = null;
		try {
			await this.#read();
		} catch {
			this.#workout = null;
			this.#sets = [];
			this.#status = 'failed';
		}
	}

	correct(
		setId: string,
		numbers: Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>,
	): Promise<Result> {
		const plain = { weight: numbers.weight, reps: numbers.reps, seconds: numbers.seconds };
		return this.#enqueue(async () => {
			const workout = this.#workout;
			const target = this.#sets.find((set) => set.id === setId);
			if (this.#status !== 'ready' || !workout || !target) return 'failed';

			const updated: Unstamped<WorkoutSet> = { ...unstampSet(target), ...plain };
			const db = await database();
			const updatedAt = await db.save({ sets: [updated] }, {}, workout);
			const nextUpdatedAt = updatedAt ?? workout.updatedAt;
			this.#workout = { ...workout, updatedAt: nextUpdatedAt };
			this.#sets = this.#sets.map((set) =>
				set.id === setId ? { ...set, ...plain, updatedAt: nextUpdatedAt } : set,
			);
			return 'saved';
		});
	}

	removeSet(setId: string): Promise<Result> {
		return this.#enqueue(async () => {
			const workout = this.#workout;
			const target = this.#sets.find((set) => set.id === setId);
			if (this.#status !== 'ready' || !workout || !target) return 'failed';

			const others = this.#sets
				.filter((set) => set.exerciseId === target.exerciseId && set.id !== setId)
				.sort((a, b) => a.order - b.order);
			const renumbered = others.map((set, order) => ({ ...unstampSet(set), order }));
			const exerciseIndex = workout.exerciseIds.indexOf(target.exerciseId);
			const removedExercise = others.length === 0 && exerciseIndex >= 0;
			const nextExerciseIds = removedExercise
				? workout.exerciseIds.filter((id) => id !== target.exerciseId)
				: workout.exerciseIds;

			const db = await database();
			const putWorkout = removedExercise
				? { ...unstampWorkout(workout), exerciseIds: nextExerciseIds }
				: undefined;
			const updatedAt = await db.save(
				{ workouts: putWorkout ? [putWorkout] : [], sets: renumbered },
				{ sets: [setId] },
				workout,
			);
			const nextUpdatedAt = updatedAt ?? workout.updatedAt;
			const updatedById = new Map(
				renumbered.map((set) => [set.id, { ...set, updatedAt: nextUpdatedAt, deletedAt: null }]),
			);
			this.#workout = { ...workout, exerciseIds: [...nextExerciseIds], updatedAt: nextUpdatedAt };
			this.#sets = this.#sets
				.filter((set) => set.id !== setId)
				.map((set) => updatedById.get(set.id) ?? set);
			this.#removed = { set: { ...target }, exerciseIndex, removedExercise };
			return 'saved';
		});
	}

	undo(): Promise<Result> {
		return this.#enqueue(async () => {
			const workout = this.#workout;
			const removed = this.#removed;
			if (this.#status !== 'ready' || !workout || !removed) return 'failed';

			const { set: target, exerciseIndex, removedExercise } = removed;
			const current = this.#sets
				.filter((set) => set.exerciseId === target.exerciseId)
				.sort((a, b) => a.order - b.order);
			const at = Math.min(Math.max(0, target.order), current.length);
			const restoredList = [...current];
			restoredList.splice(at, 0, target);
			const renumbered = restoredList.map((set, order) => ({ ...unstampSet(set), order }));

			const needsExercise = removedExercise && !workout.exerciseIds.includes(target.exerciseId);
			const nextExerciseIds = [...workout.exerciseIds];
			if (needsExercise) {
				nextExerciseIds.splice(
					Math.min(Math.max(0, exerciseIndex), nextExerciseIds.length),
					0,
					target.exerciseId,
				);
			}

			const db = await database();
			const putWorkout = needsExercise
				? { ...unstampWorkout(workout), exerciseIds: nextExerciseIds }
				: undefined;
			const updatedAt = await db.save(
				{ workouts: putWorkout ? [putWorkout] : [], sets: renumbered },
				{},
				workout,
			);
			const nextUpdatedAt = updatedAt ?? workout.updatedAt;
			const updatedById = new Map(
				renumbered.map((set) => [set.id, { ...set, updatedAt: nextUpdatedAt, deletedAt: null }]),
			);
			const restoredRow = updatedById.get(target.id);
			this.#workout = { ...workout, exerciseIds: nextExerciseIds, updatedAt: nextUpdatedAt };
			this.#sets = [
				...this.#sets.map((set) => updatedById.get(set.id) ?? set),
				...(restoredRow ? [restoredRow] : []),
			];
			this.#removed = null;
			return 'saved';
		});
	}

	dismissUndo(): void {
		this.#removed = null;
	}

	rename(name: string): Promise<Result> {
		const trimmed = name.trim();
		return this.#enqueue(async () => {
			const workout = this.#workout;
			if (this.#status !== 'ready' || !workout) return 'failed';

			const db = await database();
			const putWorkout: Unstamped<Workout> = { ...unstampWorkout(workout), name: trimmed };
			const updatedAt = await db.save({ workouts: [putWorkout] }, {}, workout);
			this.#workout = { ...workout, name: trimmed, updatedAt: updatedAt ?? workout.updatedAt };
			return 'saved';
		});
	}

	remove(): Promise<Result> {
		return this.#enqueue(async () => {
			const workout = this.#workout;
			if (this.#status !== 'ready' || !workout) return 'failed';

			const db = await database();
			await db.save({}, { workouts: [workout.id] }, workout);
			this.#workout = null;
			this.#sets = [];
			this.#removed = null;
			this.#status = 'deleted';
			return 'saved';
		});
	}

	async #read(): Promise<void> {
		const db = await database();
		const workout = await db.get('workouts', this.id);
		if (!workout || workout.finishedAt === OPEN) {
			this.#workout = null;
			this.#sets = [];
			this.#status = 'missing';
			return;
		}
		const sets = await db.setsOf(this.id);
		this.#workout = workout;
		this.#sets = sets;
		this.#status = 'ready';
	}

	#enqueue(run: () => Promise<Result>): Promise<Result> {
		const job = this.#queue.then(async (): Promise<Result> => {
			try {
				return await run();
			} catch (error) {
				if (isStale(error)) {
					this.#removed = null;
					try {
						await this.#read();
					} catch {
						this.#workout = null;
						this.#sets = [];
						this.#status = 'failed';
					}
					return 'changed';
				}
				return 'failed';
			}
		});
		this.#queue = job.then(
			() => {},
			() => {},
		);
		return job;
	}
}
