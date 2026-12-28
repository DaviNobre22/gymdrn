import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import {
	type Changes,
	OPEN,
	type Removals,
	type Unstamped,
	type Workout,
	type WorkoutSet,
} from '#lib/db/types.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { formatWeight, parseReps, parseTime, parseWeight, splitTime } from './values';

export type WorkoutStatus = 'idle' | 'loading' | 'failed' | 'none' | 'open';
export type SetError = 'fillFirst' | 'saveFailed' | null;
export type SetField = 'weight' | 'reps' | 'minutes' | 'seconds';

const UNDO_MS = 8000;

export class SetState {
	readonly id: string;
	readonly workoutId: string;
	readonly exerciseId: string;
	readonly kind: WorkoutSet['kind'];
	order = $state(0);
	weight = $state<number | null>(null);
	reps = $state<number | null>(null);
	seconds = $state<number | null>(null);
	desiredDoneAt: number | null;
	confirmedDoneAt = $state<number | null>(null);
	weightText = $state('');
	repsText = $state('');
	minutesText = $state('');
	secondsText = $state('');
	error = $state<SetError>(null);
	rev = 0;

	constructor(
		data: Unstamped<WorkoutSet>,
		weightText = '',
		repsText = '',
		minutesText = '',
		secondsText = '',
	) {
		this.id = data.id;
		this.workoutId = data.workoutId;
		this.exerciseId = data.exerciseId;
		this.kind = data.kind;
		this.order = data.order;
		this.weight = data.weight;
		this.reps = data.reps;
		this.seconds = data.seconds;
		this.desiredDoneAt = data.doneAt;
		this.confirmedDoneAt = data.doneAt;
		this.weightText = weightText;
		this.repsText = repsText;
		this.minutesText = minutesText;
		this.secondsText = secondsText;
	}
}

interface SetSnapshot {
	data: Unstamped<WorkoutSet>;
	weightText: string;
	repsText: string;
	minutesText: string;
	secondsText: string;
}

export type UndoItem =
	| {
			kind: 'set';
			exerciseId: string;
			index: number;
			set: SetSnapshot;
	  }
	| {
			kind: 'exercise';
			exerciseId: string;
			index: number;
			sets: SetSnapshot[];
	  };

type QueueOp =
	| {
			type: 'flush';
			revertSetId?: string;
			revertDoneAt?: number | null;
	  }
	| {
			type: 'addExercise';
			exerciseId: string;
			workout: Unstamped<Workout>;
			sets: SetState[];
			resolve: () => void;
			reject: (error: unknown) => void;
	  }
	| {
			type: 'removeSet';
			setId: string;
			renumbered: SetState[];
	  }
	| {
			type: 'removeExercise';
			workout: Unstamped<Workout>;
			setIds: string[];
	  }
	| {
			type: 'restore';
			workout: Unstamped<Workout> | null;
			sets: SetState[];
			targetSetDone: Map<string, number | null>;
	  }
	| {
			type: 'finish';
			name: string;
			resolve: (ok: boolean) => void;
	  }
	| {
			type: 'discard';
			resolve: (ok: boolean) => void;
	  };

function toPlainSet(entry: SetState): Unstamped<WorkoutSet> {
	return {
		id: entry.id,
		workoutId: entry.workoutId,
		exerciseId: entry.exerciseId,
		order: entry.order,
		kind: entry.kind,
		weight: entry.weight,
		reps: entry.reps,
		seconds: entry.seconds,
		doneAt: entry.desiredDoneAt,
	};
}

function snapshotSet(entry: SetState): SetSnapshot {
	return {
		data: toPlainSet(entry),
		weightText: entry.weightText,
		repsText: entry.repsText,
		minutesText: entry.minutesText,
		secondsText: entry.secondsText,
	};
}

function makeSetState(record: Unstamped<WorkoutSet>): SetState {
	let weightText = '';
	let repsText = '';
	let minutesText = '';
	let secondsText = '';
	if (record.kind === 'weight') {
		if (record.weight !== null) weightText = formatWeight(record.weight, i18n.language);
		if (record.reps !== null) repsText = String(record.reps);
	} else if (record.kind === 'reps') {
		if (record.reps !== null) repsText = String(record.reps);
	} else if (record.seconds !== null) {
		const parts = splitTime(record.seconds);
		minutesText = parts.minutes;
		secondsText = parts.seconds;
	}
	return new SetState(record, weightText, repsText, minutesText, secondsText);
}

let status = $state<WorkoutStatus>('idle');
let workout = $state<Unstamped<Workout> | null>(null);
let setsByExercise = $state<Record<string, SetState[]>>({});
let lastSetsByExercise = $state.raw<Record<string, WorkoutSet[]>>({});
let exercisesById = $state.raw<Record<string, Exercise>>({});
let exercisesLoaded = false;
let savedNotice = $state(false);
let actionError = $state<string | null>(null);
let undoItem = $state.raw<UndoItem | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;
let loadPromise: Promise<void> | null = null;

// Plain non-reactive queue and dirty tracking (keeps heap flat over long workouts).
const setIndex = new Map<string, SetState>();
const dirtySets = new Set<string>();
let dirtyWorkout = false;
let workoutRev = 0;
const queue: QueueOp[] = [];
let running = false;

function plainWorkout(): Unstamped<Workout> | null {
	if (!workout) return null;
	return {
		id: workout.id,
		name: workout.name,
		startedAt: workout.startedAt,
		finishedAt: workout.finishedAt,
		exerciseIds: [...workout.exerciseIds],
	};
}

function clearUndo(): void {
	if (undoTimer !== null) {
		clearTimeout(undoTimer);
		undoTimer = null;
	}
	undoItem = null;
}

function showUndo(item: UndoItem): void {
	clearUndo();
	undoItem = item;
	undoTimer = setTimeout(() => {
		undoTimer = null;
		undoItem = null;
	}, UNDO_MS);
}

function resetState(nextStatus: WorkoutStatus, showSaved: boolean): void {
	clearUndo();
	workout = null;
	setsByExercise = {};
	lastSetsByExercise = {};
	setIndex.clear();
	dirtySets.clear();
	dirtyWorkout = false;
	actionError = null;
	savedNotice = showSaved;
	status = nextStatus;
}

function enqueue(op: QueueOp): void {
	if (op.type === 'flush' && op.revertSetId === undefined) {
		const last = queue[queue.length - 1];
		if (last && last.type === 'flush' && last.revertSetId === undefined) return;
	}
	queue.push(op);
	if (!running) {
		running = true;
		void drainQueue();
	}
}

async function flushDirty(revertSetId?: string, revertDoneAt?: number | null): Promise<boolean> {
	const capturedCount = dirtySets.size;
	if (capturedCount === 0 && !dirtyWorkout) return true;

	const put: Changes = {};
	const capturedEntries: SetState[] = [];
	const capturedRevs: number[] = [];
	const capturedDoneAt: (number | null)[] = [];
	const capturedWorkoutRev = dirtyWorkout ? workoutRev : -1;

	if (capturedCount > 0) {
		const list: Unstamped<WorkoutSet>[] = [];
		for (const id of dirtySets) {
			const entry = setIndex.get(id);
			if (!entry) {
				dirtySets.delete(id);
				continue;
			}
			const plain = toPlainSet(entry);
			capturedEntries.push(entry);
			capturedRevs.push(entry.rev);
			capturedDoneAt.push(plain.doneAt);
			list.push(plain);
		}
		if (list.length > 0) put.sets = list;
	}

	if (dirtyWorkout) {
		const snap = plainWorkout();
		if (snap) put.workouts = [snap];
		else dirtyWorkout = false;
	}

	if (!put.sets && !put.workouts) return true;

	try {
		const db = await database();
		await db.save(put);
		for (let i = 0; i < capturedEntries.length; i++) {
			const entry = capturedEntries[i];
			if (!entry) continue;
			entry.confirmedDoneAt = capturedDoneAt[i] ?? null;
			if (entry.rev === capturedRevs[i]) {
				dirtySets.delete(entry.id);
				if (entry.error === 'saveFailed') entry.error = null;
			}
		}
		if (capturedWorkoutRev >= 0 && workoutRev === capturedWorkoutRev) {
			dirtyWorkout = false;
		}
		actionError = null;
		return true;
	} catch {
		for (let i = 0; i < capturedEntries.length; i++) {
			const entry = capturedEntries[i];
			if (!entry) continue;
			entry.error = 'saveFailed';
			if (revertSetId === entry.id && entry.rev === capturedRevs[i]) {
				entry.desiredDoneAt = revertDoneAt ?? null;
			}
		}
		return false;
	}
}

async function runOp(op: QueueOp): Promise<void> {
	switch (op.type) {
		case 'flush': {
			await flushDirty(op.revertSetId, op.revertDoneAt);
			break;
		}
		case 'addExercise': {
			try {
				const db = await database();
				const put: Changes = {
					workouts: [op.workout],
					sets: op.sets.map(toPlainSet),
				};
				if (dirtySets.size > 0) {
					for (const id of dirtySets) {
						const entry = setIndex.get(id);
						if (!entry) continue;
						if (op.sets.some((s) => s.id === id)) continue;
						put.sets?.push(toPlainSet(entry));
					}
				}
				const extraCaptured = [...dirtySets]
					.map((id) => {
						const entry = setIndex.get(id);
						return entry ? { entry, rev: entry.rev, doneAt: entry.desiredDoneAt } : null;
					})
					.filter((item): item is NonNullable<typeof item> => item !== null);
				const capturedWorkoutRev = workoutRev;

				await db.save(put);
				for (const item of extraCaptured) {
					item.entry.confirmedDoneAt = item.doneAt;
					if (item.entry.rev === item.rev) {
						dirtySets.delete(item.entry.id);
						if (item.entry.error === 'saveFailed') item.entry.error = null;
					}
				}
				if (workoutRev === capturedWorkoutRev) dirtyWorkout = false;
				actionError = null;
				op.resolve();
			} catch (error) {
				op.reject(error);
			}
			break;
		}
		case 'removeSet': {
			try {
				const db = await database();
				const put: Changes = {};
				const extra: { entry: SetState; rev: number; doneAt: number | null }[] = [];
				const setList: Unstamped<WorkoutSet>[] = [];
				const seen = new Set<string>();
				for (const entry of op.renumbered) {
					seen.add(entry.id);
					extra.push({ entry, rev: entry.rev, doneAt: entry.desiredDoneAt });
					setList.push(toPlainSet(entry));
				}
				for (const id of dirtySets) {
					if (seen.has(id) || id === op.setId) continue;
					const entry = setIndex.get(id);
					if (!entry) continue;
					extra.push({ entry, rev: entry.rev, doneAt: entry.desiredDoneAt });
					setList.push(toPlainSet(entry));
				}
				if (setList.length > 0) put.sets = setList;
				const remove: Removals = { sets: [op.setId] };
				await db.save(put, remove);
				dirtySets.delete(op.setId);
				for (const item of extra) {
					item.entry.confirmedDoneAt = item.doneAt;
					if (item.entry.rev === item.rev) {
						dirtySets.delete(item.entry.id);
						if (item.entry.error === 'saveFailed') item.entry.error = null;
					}
				}
				actionError = null;
			} catch {
				actionError = 'actionFailed';
			}
			break;
		}
		case 'removeExercise': {
			try {
				const db = await database();
				const removeSetIds = new Set(op.setIds);
				const extra: { entry: SetState; rev: number; doneAt: number | null }[] = [];
				const put: Changes = { workouts: [op.workout] };
				const setList: Unstamped<WorkoutSet>[] = [];
				for (const id of dirtySets) {
					if (removeSetIds.has(id)) continue;
					const entry = setIndex.get(id);
					if (!entry) continue;
					extra.push({ entry, rev: entry.rev, doneAt: entry.desiredDoneAt });
					setList.push(toPlainSet(entry));
				}
				if (setList.length > 0) put.sets = setList;
				const capturedWorkoutRev = workoutRev;
				await db.save(put, op.setIds.length > 0 ? { sets: op.setIds } : undefined);
				for (const id of op.setIds) dirtySets.delete(id);
				for (const item of extra) {
					item.entry.confirmedDoneAt = item.doneAt;
					if (item.entry.rev === item.rev) {
						dirtySets.delete(item.entry.id);
						if (item.entry.error === 'saveFailed') item.entry.error = null;
					}
				}
				if (workoutRev === capturedWorkoutRev) dirtyWorkout = false;
				actionError = null;
			} catch {
				actionError = 'actionFailed';
			}
			break;
		}
		case 'restore': {
			try {
				const db = await database();
				const put: Changes = {};
				const capturedSets: { entry: SetState; rev: number; doneAt: number | null }[] = [];
				const setList: Unstamped<WorkoutSet>[] = [];
				const seen = new Set<string>();
				if (op.workout) put.workouts = [op.workout];
				for (const entry of op.sets) {
					seen.add(entry.id);
					const doneAt = op.targetSetDone.get(entry.id) ?? entry.desiredDoneAt;
					capturedSets.push({ entry, rev: entry.rev, doneAt });
					setList.push(toPlainSet(entry));
				}
				for (const id of dirtySets) {
					if (seen.has(id)) continue;
					const entry = setIndex.get(id);
					if (!entry) continue;
					capturedSets.push({ entry, rev: entry.rev, doneAt: entry.desiredDoneAt });
					setList.push(toPlainSet(entry));
				}
				if (setList.length > 0) put.sets = setList;
				const capturedWorkoutRev = op.workout ? workoutRev : -1;
				await db.save(put);
				for (const item of capturedSets) {
					item.entry.confirmedDoneAt = item.doneAt;
					if (item.entry.rev === item.rev) {
						dirtySets.delete(item.entry.id);
						if (item.entry.error === 'saveFailed') item.entry.error = null;
					}
				}
				if (capturedWorkoutRev >= 0 && workoutRev === capturedWorkoutRev) {
					dirtyWorkout = false;
				}
				actionError = null;
			} catch {
				actionError = 'actionFailed';
			}
			break;
		}
		case 'finish': {
			if (!workout) {
				op.resolve(false);
				break;
			}
			try {
				await flushDirty();
				const db = await database();
				const keptSets: Unstamped<WorkoutSet>[] = [];
				const removedSetIds: string[] = [];
				const keptExerciseIds: string[] = [];

				for (const exerciseId of workout.exerciseIds) {
					const list = setsByExercise[exerciseId] ?? [];
					let order = 0;
					for (const entry of list) {
						if (entry.confirmedDoneAt !== null) {
							keptSets.push({
								...toPlainSet(entry),
								order: order++,
								doneAt: entry.confirmedDoneAt,
							});
						} else {
							removedSetIds.push(entry.id);
						}
					}
					if (order > 0) keptExerciseIds.push(exerciseId);
				}

				const finished: Unstamped<Workout> = {
					id: workout.id,
					name: op.name.trim(),
					startedAt: workout.startedAt,
					finishedAt: Date.now(),
					exerciseIds: keptExerciseIds,
				};

				await db.save(
					{ workouts: [finished], ...(keptSets.length > 0 ? { sets: keptSets } : {}) },
					removedSetIds.length > 0 ? { sets: removedSetIds } : undefined,
				);
				resetState('none', true);
				op.resolve(true);
			} catch {
				op.resolve(false);
			}
			break;
		}
		case 'discard': {
			if (!workout) {
				op.resolve(false);
				break;
			}
			try {
				const db = await database();
				await db.save({}, { workouts: [workout.id] });
				resetState('none', false);
				op.resolve(true);
			} catch {
				op.resolve(false);
			}
			break;
		}
	}
}

async function drainQueue(): Promise<void> {
	while (queue.length > 0) {
		const op = queue.shift();
		if (op) await runOp(op);
	}
	running = false;
}

function getFallbackValues(
	exerciseId: string,
	index: number,
): { weight: number | null; reps: number | null; seconds: number | null } {
	const lastList = lastSetsByExercise[exerciseId];
	const last =
		lastList && lastList.length > 0
			? (lastList[index] ?? lastList[lastList.length - 1])
			: undefined;
	const currentList = setsByExercise[exerciseId];
	const prev = index > 0 && currentList ? currentList[index - 1] : undefined;

	return {
		weight: last?.weight ?? prev?.weight ?? null,
		reps: last?.reps ?? prev?.reps ?? null,
		seconds: last?.seconds ?? prev?.seconds ?? null,
	};
}

function hasValidFieldsForEntry(entry: SetState): boolean {
	if (entry.kind === 'weight') {
		const w = parseWeight(entry.weightText);
		const r = parseReps(entry.repsText);
		return typeof w === 'number' && typeof r === 'number';
	}
	if (entry.kind === 'reps') {
		const r = parseReps(entry.repsText);
		return typeof r === 'number';
	}
	const s = parseTime(entry.minutesText, entry.secondsText);
	return typeof s === 'number';
}

function markSetDirty(entry: SetState): void {
	entry.rev++;
	dirtySets.add(entry.id);
}

function markWorkoutDirty(): void {
	workoutRev++;
	dirtyWorkout = true;
}

async function ensureExercisesLoaded(): Promise<void> {
	if (exercisesLoaded) return;
	const { loadExercises } = await import('#lib/exercises/library.ts');
	const list = await loadExercises();
	const map: Record<string, Exercise> = { ...exercisesById };
	for (const item of list) {
		if (!Object.hasOwn(map, item.id)) map[item.id] = item;
	}
	exercisesById = map;
	exercisesLoaded = true;
}

export const workoutStore = {
	get status() {
		return status;
	},
	get workout() {
		return workout;
	},
	get setsByExercise() {
		return setsByExercise;
	},
	get lastSetsByExercise() {
		return lastSetsByExercise;
	},
	get exercisesById() {
		return exercisesById;
	},
	get savedNotice() {
		return savedNotice;
	},
	get actionError() {
		return actionError;
	},
	get undoItem() {
		return undoItem;
	},
	get doneCount(): number {
		let count = 0;
		for (const id of workout?.exerciseIds ?? []) {
			for (const entry of setsByExercise[id] ?? []) {
				if (entry.confirmedDoneAt !== null) count++;
			}
		}
		return count;
	},
	get notDoneCount(): number {
		let count = 0;
		for (const id of workout?.exerciseIds ?? []) {
			for (const entry of setsByExercise[id] ?? []) {
				if (entry.confirmedDoneAt === null) count++;
			}
		}
		return count;
	},

	dismissSavedNotice(): void {
		savedNotice = false;
	},

	clearActionError(): void {
		actionError = null;
	},

	load(): Promise<void> {
		if (status === 'open') return Promise.resolve();
		if (loadPromise) return loadPromise;

		status = 'loading';
		loadPromise = (async () => {
			try {
				const db = await database();
				const open = await db.openWorkout();
				if (!open) {
					workout = null;
					setsByExercise = {};
					lastSetsByExercise = {};
					setIndex.clear();
					status = 'none';
					return;
				}

				const [{ loadExercises }, sets, lastEntries] = await Promise.all([
					import('#lib/exercises/library.ts'),
					db.setsOf(open.id),
					Promise.all(open.exerciseIds.map(async (id) => [id, await db.lastSets(id)] as const)),
				]);
				const allExercises = await loadExercises();

				const exMap: Record<string, Exercise> = {};
				for (const item of allExercises) exMap[item.id] = item;
				exercisesById = exMap;
				exercisesLoaded = true;

				const lastMap: Record<string, WorkoutSet[]> = {};
				for (const [id, list] of lastEntries) lastMap[id] = list;
				lastSetsByExercise = lastMap;

				const grouped: Record<string, SetState[]> = {};
				for (const id of open.exerciseIds) grouped[id] = [];
				setIndex.clear();
				for (const row of sets) {
					const entry = makeSetState(row);
					setIndex.set(entry.id, entry);
					let list = grouped[row.exerciseId];
					if (!list) {
						list = [];
						grouped[row.exerciseId] = list;
					}
					list.push(entry);
				}

				dirtySets.clear();
				dirtyWorkout = false;
				actionError = null;
				savedNotice = false;
				workout = {
					id: open.id,
					name: open.name,
					startedAt: open.startedAt,
					finishedAt: open.finishedAt,
					exerciseIds: [...open.exerciseIds],
				};
				setsByExercise = grouped;
				status = 'open';
			} catch {
				status = 'failed';
			} finally {
				loadPromise = null;
			}
		})();

		return loadPromise;
	},

	async start(): Promise<boolean> {
		savedNotice = false;
		actionError = null;
		const fresh: Unstamped<Workout> = {
			id: newId(),
			name: '',
			startedAt: Date.now(),
			finishedAt: OPEN,
			exerciseIds: [],
		};
		try {
			const db = await database();
			await db.save({ workouts: [fresh] });
			workout = fresh;
			setsByExercise = {};
			lastSetsByExercise = {};
			setIndex.clear();
			dirtySets.clear();
			dirtyWorkout = false;
			status = 'open';
			return true;
		} catch {
			actionError = 'startFailed';
			return false;
		}
	},

	async addExercise(exercise: Exercise): Promise<boolean> {
		if (status === 'idle' || status === 'loading') {
			await this.load();
		}
		if (!workout) return false;

		exercisesById = { ...exercisesById, [exercise.id]: exercise };
		if (workout.exerciseIds.includes(exercise.id)) return true;

		try {
			const db = await database();
			const [last] = await Promise.all([db.lastSets(exercise.id), ensureExercisesLoaded()]);
			const count = Math.max(1, last.length);
			const newSets: SetState[] = [];
			for (let order = 0; order < count; order++) {
				const entry = new SetState({
					id: newId(),
					workoutId: workout.id,
					exerciseId: exercise.id,
					order,
					kind: exercise.kind,
					weight: null,
					reps: null,
					seconds: null,
					doneAt: null,
				});
				setIndex.set(entry.id, entry);
				newSets.push(entry);
			}

			workout.exerciseIds = [...workout.exerciseIds, exercise.id];
			setsByExercise[exercise.id] = newSets;
			lastSetsByExercise = { ...lastSetsByExercise, [exercise.id]: last };

			const snap = plainWorkout();
			if (!snap) return false;

			await new Promise<void>((resolve, reject) => {
				enqueue({
					type: 'addExercise',
					exerciseId: exercise.id,
					workout: snap,
					sets: newSets,
					resolve,
					reject,
				});
			});
			return true;
		} catch {
			return false;
		}
	},

	addSet(exerciseId: string): void {
		if (!workout) return;
		const list = setsByExercise[exerciseId];
		if (!list) return;
		const fallbackKind = exercisesById[exerciseId]?.kind ?? list[0]?.kind ?? 'weight';
		const entry = new SetState({
			id: newId(),
			workoutId: workout.id,
			exerciseId,
			order: list.length,
			kind: fallbackKind,
			weight: null,
			reps: null,
			seconds: null,
			doneAt: null,
		});
		setIndex.set(entry.id, entry);
		list.push(entry);
		markSetDirty(entry);
		enqueue({ type: 'flush' });
	},

	lastSetFor(exerciseId: string, index: number): WorkoutSet | undefined {
		return lastSetsByExercise[exerciseId]?.[index];
	},

	fallbackRowFor(exerciseId: string, index: number): WorkoutSet | SetState | undefined {
		const lastList = lastSetsByExercise[exerciseId];
		if (lastList && lastList.length > 0) {
			return lastList[index] ?? lastList[lastList.length - 1];
		}
		return index > 0 ? setsByExercise[exerciseId]?.[index - 1] : undefined;
	},

	updateField(entry: SetState, field: SetField, rawValue: string): void {
		if (field === 'weight') entry.weightText = rawValue;
		else if (field === 'reps') entry.repsText = rawValue;
		else if (field === 'minutes') entry.minutesText = rawValue;
		else entry.secondsText = rawValue;

		const isDone = entry.confirmedDoneAt !== null || entry.desiredDoneAt !== null;

		if (isDone) {
			// A done set must always keep valid numbers on the phone.
			if (entry.kind === 'weight') {
				const w = parseWeight(entry.weightText);
				const r = parseReps(entry.repsText);
				if (typeof w !== 'number' || typeof r !== 'number') return;
				entry.weight = w;
				entry.reps = r;
			} else if (entry.kind === 'reps') {
				const r = parseReps(entry.repsText);
				if (typeof r !== 'number') return;
				entry.reps = r;
			} else {
				const s = parseTime(entry.minutesText, entry.secondsText);
				if (typeof s !== 'number') return;
				entry.seconds = s;
			}
			if (entry.error === 'fillFirst') entry.error = null;
			markSetDirty(entry);
			enqueue({ type: 'flush' });
			return;
		}

		let shouldSave = false;
		if (entry.kind === 'weight') {
			const w = parseWeight(entry.weightText);
			const r = parseReps(entry.repsText);
			if (w !== undefined && w !== entry.weight) {
				entry.weight = w;
				shouldSave = true;
			}
			if (r !== undefined && r !== entry.reps) {
				entry.reps = r;
				shouldSave = true;
			}
		} else if (entry.kind === 'reps') {
			const r = parseReps(entry.repsText);
			if (r !== undefined && r !== entry.reps) {
				entry.reps = r;
				shouldSave = true;
			}
		} else {
			const s = parseTime(entry.minutesText, entry.secondsText);
			if (s !== undefined && s !== entry.seconds) {
				entry.seconds = s;
				shouldSave = true;
			}
		}

		if (entry.error === 'fillFirst' && hasValidFieldsForEntry(entry)) {
			entry.error = null;
		}

		if (shouldSave) {
			markSetDirty(entry);
			enqueue({ type: 'flush' });
		}
	},

	toggleDone(entry: SetState, index: number): { focusField?: SetField } {
		if (entry.confirmedDoneAt !== null) {
			const previousDoneAt = entry.confirmedDoneAt;
			entry.desiredDoneAt = null;
			entry.error = null;
			markSetDirty(entry);
			enqueue({
				type: 'flush',
				revertSetId: entry.id,
				revertDoneAt: previousDoneAt,
			});
			return {};
		}

		const fallback = getFallbackValues(entry.exerciseId, index);
		const previousDoneAt = entry.confirmedDoneAt;

		if (entry.kind === 'weight') {
			const rawW = parseWeight(entry.weightText);
			const rawR = parseReps(entry.repsText);
			if (rawW === undefined) {
				entry.error = 'fillFirst';
				return { focusField: 'weight' };
			}
			if (rawR === undefined) {
				entry.error = 'fillFirst';
				return { focusField: 'reps' };
			}
			const w = rawW ?? fallback.weight;
			const r = rawR ?? fallback.reps;
			if (w === null) {
				entry.error = 'fillFirst';
				return { focusField: 'weight' };
			}
			if (r === null) {
				entry.error = 'fillFirst';
				return { focusField: 'reps' };
			}
			entry.weight = w;
			entry.reps = r;
			if (rawW === null) entry.weightText = formatWeight(w, i18n.language);
			if (rawR === null) entry.repsText = String(r);
		} else if (entry.kind === 'reps') {
			const rawR = parseReps(entry.repsText);
			if (rawR === undefined) {
				entry.error = 'fillFirst';
				return { focusField: 'reps' };
			}
			const r = rawR ?? fallback.reps;
			if (r === null) {
				entry.error = 'fillFirst';
				return { focusField: 'reps' };
			}
			entry.reps = r;
			if (rawR === null) entry.repsText = String(r);
		} else {
			const rawS = parseTime(entry.minutesText, entry.secondsText);
			if (rawS === undefined) {
				entry.error = 'fillFirst';
				const minParsed = entry.minutesText.trim();
				return {
					focusField: minParsed !== '' && !/^\d+$/.test(minParsed) ? 'minutes' : 'seconds',
				};
			}
			const s = rawS ?? fallback.seconds;
			if (s === null) {
				entry.error = 'fillFirst';
				return { focusField: 'minutes' };
			}
			entry.seconds = s;
			if (rawS === null) {
				const parts = splitTime(s);
				entry.minutesText = parts.minutes;
				entry.secondsText = parts.seconds;
			}
		}

		entry.error = null;
		entry.desiredDoneAt = Date.now();
		markSetDirty(entry);
		enqueue({
			type: 'flush',
			revertSetId: entry.id,
			revertDoneAt: previousDoneAt,
		});
		return {};
	},

	removeSet(exerciseId: string, setId: string): void {
		const list = setsByExercise[exerciseId];
		if (!list) return;
		const index = list.findIndex((item) => item.id === setId);
		if (index < 0) return;
		const removed = list[index];
		if (!removed) return;

		showUndo({
			kind: 'set',
			exerciseId,
			index,
			set: snapshotSet(removed),
		});

		list.splice(index, 1);
		setIndex.delete(setId);
		const renumbered: SetState[] = [];
		for (let i = index; i < list.length; i++) {
			const item = list[i];
			if (!item) continue;
			item.order = i;
			markSetDirty(item);
			renumbered.push(item);
		}
		enqueue({ type: 'removeSet', setId, renumbered });
	},

	removeExercise(exerciseId: string): void {
		if (!workout) return;
		const index = workout.exerciseIds.indexOf(exerciseId);
		if (index < 0) return;
		const list = setsByExercise[exerciseId] ?? [];
		const setIds = list.map((item) => item.id);

		showUndo({
			kind: 'exercise',
			exerciseId,
			index,
			sets: list.map(snapshotSet),
		});

		for (const id of setIds) setIndex.delete(id);
		const nextIds = [...workout.exerciseIds];
		nextIds.splice(index, 1);
		workout.exerciseIds = nextIds;
		delete setsByExercise[exerciseId];
		markWorkoutDirty();

		const snap = plainWorkout();
		if (!snap) return;
		enqueue({ type: 'removeExercise', workout: snap, setIds });
	},

	moveExercise(exerciseId: string, direction: -1 | 1): void {
		if (!workout) return;
		const index = workout.exerciseIds.indexOf(exerciseId);
		const target = index + direction;
		if (index < 0 || target < 0 || target >= workout.exerciseIds.length) return;
		const next = [...workout.exerciseIds];
		const a = next[index];
		const b = next[target];
		if (!a || !b) return;
		next[index] = b;
		next[target] = a;
		workout.exerciseIds = next;
		markWorkoutDirty();
		enqueue({ type: 'flush' });
	},

	undo(): { focusExerciseId: string; focusSetId?: string } | null {
		const item = undoItem;
		if (!item || !workout) return null;
		clearUndo();

		if (item.kind === 'set') {
			const list = setsByExercise[item.exerciseId];
			if (!list) return null;
			const restored = new SetState(
				item.set.data,
				item.set.weightText,
				item.set.repsText,
				item.set.minutesText,
				item.set.secondsText,
			);
			// Only show as done once saved back onto the phone.
			restored.confirmedDoneAt = null;
			const at = Math.min(item.index, list.length);
			list.splice(at, 0, restored);
			setIndex.set(restored.id, restored);

			const targetSetDone = new Map<string, number | null>();
			const touched: SetState[] = [];
			for (let i = at; i < list.length; i++) {
				const entry = list[i];
				if (!entry) continue;
				entry.order = i;
				markSetDirty(entry);
				touched.push(entry);
				targetSetDone.set(entry.id, entry.desiredDoneAt);
			}
			enqueue({
				type: 'restore',
				workout: null,
				sets: touched,
				targetSetDone,
			});
			return { focusExerciseId: item.exerciseId, focusSetId: restored.id };
		}

		const nextIds = [...workout.exerciseIds];
		const at = Math.min(item.index, nextIds.length);
		if (!nextIds.includes(item.exerciseId)) {
			nextIds.splice(at, 0, item.exerciseId);
			workout.exerciseIds = nextIds;
			markWorkoutDirty();
		}

		const restoredSets: SetState[] = [];
		const targetSetDone = new Map<string, number | null>();
		for (let i = 0; i < item.sets.length; i++) {
			const snap = item.sets[i];
			if (!snap) continue;
			const entry = new SetState(
				{ ...snap.data, order: i },
				snap.weightText,
				snap.repsText,
				snap.minutesText,
				snap.secondsText,
			);
			entry.confirmedDoneAt = null;
			setIndex.set(entry.id, entry);
			markSetDirty(entry);
			restoredSets.push(entry);
			targetSetDone.set(entry.id, entry.desiredDoneAt);
		}
		setsByExercise[item.exerciseId] = restoredSets;

		const snap = plainWorkout();
		enqueue({
			type: 'restore',
			workout: snap,
			sets: restoredSets,
			targetSetDone,
		});
		return { focusExerciseId: item.exerciseId };
	},

	finish(name: string): Promise<boolean> {
		clearUndo();
		return new Promise<boolean>((resolve) => {
			enqueue({ type: 'finish', name, resolve });
		});
	},

	discard(): Promise<boolean> {
		clearUndo();
		return new Promise<boolean>((resolve) => {
			enqueue({ type: 'discard', resolve });
		});
	},
};
