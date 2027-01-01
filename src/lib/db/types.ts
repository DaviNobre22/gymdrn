import type { IDBPTransaction } from 'idb';

/** How a set is measured. Weights are in kg, times in seconds. */
export type Kind = 'weight' | 'reps' | 'time';

/** Set by the database on every write, never by the caller. Times are ms since 1970. */
export interface Stamps {
	updatedAt: number;
	deletedAt: number | null;
}

/** `finishedAt` of a workout still under way. IndexedDB can't index `null`. */
export const OPEN = 0;

/**
 * Goes up each time sync changes a record. It stays on this phone and lets an open screen notice a
 * change that came with the same `updatedAt`. Moving `updatedAt` instead would let an old change
 * beat a newer one. Set by the database.
 */
type Received = number;

export interface Workout extends Stamps {
	id: string;
	name: string;
	/** When `name` last changed. Set by the database: changing a set moves `updatedAt` too. */
	namedAt?: number;
	received?: Received;
	startedAt: number;
	finishedAt: number;
	/** In the order shown. An exercise appears once per workout. */
	exerciseIds: string[];
}

export interface WorkoutSet extends Stamps {
	id: string;
	workoutId: string;
	exerciseId: string;
	/** Position within its exercise. */
	order: number;
	kind: Kind;
	weight: number | null;
	reps: number | null;
	seconds: number | null;
	/** `null` until the set is marked done. */
	doneAt: number | null;
	/** Removed with its workout, keeping `updatedAt` so a later edit restores it. */
	withWorkout?: true;
}

export interface RoutineExercise {
	exerciseId: string;
	sets: Pick<WorkoutSet, 'kind' | 'weight' | 'reps' | 'seconds'>[];
}

/** What a routine said at one time. */
export interface RoutineVersion {
	name: string;
	exercises: RoutineExercise[];
	updatedAt: number;
	deleted: boolean;
}

/**
 * How much later than what it replaces an agent's change or its undo is, at least. A phone whose
 * clock is behind moves on by 1 with each edit, so its edits never get the time of one of these.
 */
export const AGENT_STEP_MS = 1000;

/** The routine is as an agent left it, and this is what it takes to undo that. */
export interface AgentChange {
	/** The agent's name, as in the list of connected ones. */
	name: string;
	/**
	 * When each change since `mine` was made, an undo included. Tells a copy from a phone that drops
	 * `agent` from an edit.
	 */
	times: number[];
	/** The person's own last version. `deleted` when they had none. */
	mine: RoutineVersion;
	/** The person took it back: the routine is as in `mine`, and keeps being so if a later one arrives. */
	undone?: true;
}

export interface Routine extends Stamps {
	id: string;
	name: string;
	order: number;
	/** When `order` last changed. Set by the database, so moving a routine never beats an edit. */
	orderedAt?: number;
	received?: Received;
	exercises: RoutineExercise[];
	/** Gone once the person edits or removes it: that is then their version. Moving it is no edit. */
	agent?: AgentChange;
}

export interface CustomExercise extends Stamps {
	id: string;
	name: string;
	kind: Kind;
	equipment: string | null;
	primaryMuscles: string[];
	secondaryMuscles: string[];
	notes: string;
}

export interface Tables {
	workouts: Workout;
	sets: WorkoutSet;
	routines: Routine;
	customExercises: CustomExercise;
}

export type Table = keyof Tables;
/** `diets` and `days` are read and written by `nutrition/store.ts`, and aren't synced yet. */
export type Store = Table | 'outbox' | 'meta' | 'diets' | 'days';
export type Unstamped<T extends Stamps> = Omit<T, keyof Stamps>;
export type Changes = { [K in Table]?: Unstamped<Tables[K]>[] };
export type Removals = { [K in Table]?: string[] };

export type Seen = Pick<Workout, 'id' | 'updatedAt' | 'received'> & { table?: 'routines' };

export interface Database {
	/**
	 * Writes everything or nothing. Resolves once it is safely on the phone.
	 * Replaces whole records, which must be plain data (pass Svelte state through
	 * `$state.snapshot`). Bringing back a removed workout means saving its sets too.
	 *
	 * `seen` is a workout as the caller last read or wrote it. If it has since changed
	 * or gone, nothing is written and this rejects with a `StaleError`. Otherwise its
	 * `updatedAt` moves on, whatever was written, and this resolves with the new one.
	 * With `table: 'routines'` it is a routine: only checked, and its place in the list is kept.
	 */
	save(put: Changes, remove?: Removals, seen?: Seen): Promise<number | undefined>;
	get<K extends Table>(table: K, id: string): Promise<Tables[K] | undefined>;
	/** Every live record, by `order` for routines and by `name` for custom exercises. */
	list<K extends 'routines' | 'customExercises'>(table: K): Promise<Tables[K][]>;
	/** The workout under way. If there are several, the one started last. */
	openWorkout(): Promise<Workout | undefined>;
	/** Live sets of a workout, by `order`. */
	setsOf(workoutId: string): Promise<WorkoutSet[]>;
	/**
	 * Live done sets of `exerciseId` from the most recent finished, live workout
	 * that has at least one done set of that exercise, by `order`.
	 */
	lastSets(exerciseId: string): Promise<WorkoutSet[]>;
	/** Live finished workouts, the last finished first. Without their sets. */
	finishedWorkouts(): Promise<Workout[]>;
	/** Every live done set of `exerciseId`, oldest first, the workout under way included. */
	doneSets(exerciseId: string): Promise<WorkoutSet[]>;
	/** Called after each successful `save()`. */
	onSaved: (() => void) | null;
	transact<M extends 'readonly' | 'readwrite', T>(
		stores: Store[],
		mode: M,
		options: { durability?: 'default' | 'strict' | 'relaxed' } | undefined,
		run: (tx: IDBPTransaction<unknown, Store[], M>, done: Promise<void>) => Promise<T>,
	): Promise<T>;
	close(): void;
}
