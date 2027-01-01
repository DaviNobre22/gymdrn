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
import { messageTimer } from '#lib/ui/message.ts';
import { rest } from './rest.svelte';
import { type SetField, type SetNumbers, SetState } from './set.svelte';

export type { SetError, SetField } from './set.svelte';
export type { SetState };
export type WorkoutStatus = 'idle' | 'loading' | 'failed' | 'none' | 'open';
export type ActionError = 'startFailed' | 'actionFailed' | 'changedElsewhere' | null;

export interface CurrentSet {
	exerciseId: string;
	entry: SetState;
	index: number;
	count: number;
}

export type UndoItem =
	| { kind: 'set'; exerciseId: string; index: number; set: SetState }
	| { kind: 'exercise'; exerciseId: string; index: number; sets: SetState[] };

/** One transaction, and what is true once the phone has it. */
interface Batch {
	put: Changes;
	remove: Removals;
	saved(): void;
}

let status = $state<WorkoutStatus>('idle');
let loaded = $state(false);
let workout = $state<Unstamped<Workout> | null>(null);
let setsByExercise = $state<Record<string, SetState[]>>({});
let lastSetsByExercise = $state.raw<Record<string, WorkoutSet[]>>({});
let exercisesById = $state.raw<Record<string, Exercise>>({});
let savedNotice = $state<{ id: string; name: string } | null>(null);
let problem = $state.raw<{ kind: NonNullable<ActionError> } | null>(null);
let undoItem = $state.raw<UndoItem | null>(null);
let leavingUndo: UndoItem | null = null;

const undoTimer = messageTimer(
	() => {
		leavingUndo = undoItem;
		undoItem = null;
	},
	() => {
		leavingUndo = null;
	},
);
let loadPromise: Promise<void> | null = null;
let starting = false;
let addedId: string | null = null;
/** The open workout as last read from the phone or written to it. */
let seen: Pick<Workout, 'id' | 'updatedAt'> | undefined;

/** Sets the phone does not have as they are here, removed ones included. */
const dirty = new Set<SetState>();
let workoutRev = 0;
let savedWorkoutRev = 0;
/** An action the workout screen answers for is still waiting to be saved. */
let reported = false;
let writing: Promise<boolean> | null = null;

function clearUndo(): void {
	undoTimer.stop();
	undoItem = null;
	leavingUndo = null;
}

function showUndo(item: UndoItem): void {
	clearUndo();
	undoItem = item;
	undoTimer.start();
}

/** Leaves memory with nothing waiting to be saved. */
function reset(next: WorkoutStatus): void {
	clearUndo();
	workout = null;
	setsByExercise = {};
	lastSetsByExercise = {};
	dirty.clear();
	savedWorkoutRev = workoutRev;
	reported = false;
	status = next;
}

function hasExercise(exerciseId: string): boolean {
	return workout?.exerciseIds.includes(exerciseId) ?? false;
}

function allSets(): SetState[] {
	return (workout?.exerciseIds ?? []).flatMap((id) => setsByExercise[id] ?? []);
}

/** `byPerson` tells an edit from a renumbering: only an edit can show an error on its set. */
function mark(entry: SetState, byPerson = false): void {
	if (entry.workoutId !== workout?.id) return;
	entry.rev++;
	if (byPerson) entry.editRev = entry.rev;
	dirty.add(entry);
}

function renumber(list: SetState[], from: number): void {
	for (const [order, entry] of list.entries()) {
		if (order < from) continue;
		entry.order = order;
		mark(entry);
	}
}

/** Everything the phone does not have yet, copied together with its revisions. */
function pending(): Batch | null {
	if (!workout || (dirty.size === 0 && workoutRev === savedWorkoutRev)) return null;
	const rev = workoutRev;
	const record = rev === savedWorkoutRev ? null : $state.snapshot(workout);
	const sent = [...dirty].map((entry) => ({
		entry,
		rev: entry.rev,
		row: entry.removed ? null : $state.snapshot(entry.toPlain()),
	}));
	return {
		put: {
			workouts: record ? [record] : [],
			sets: sent.flatMap(({ row }) => row ?? []),
		},
		remove: { sets: sent.flatMap(({ entry, row }) => (row ? [] : entry.id)) },
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
		saved() {
			let latest: { entry: SetState; doneAt: number } | null = null;
			for (const { entry, rev, row } of sent) {
				const wasDone = entry.confirmedDoneAt;
				const doneAt = row?.doneAt ?? null;
				const late = entry.saved(rev, doneAt);
				if (entry.rev === rev) dirty.delete(entry);
				if (late) mark(entry, true);
				if (row && doneAt === null && wasDone !== null) rest.unmark(entry.id);
				if (entry.justMarked && doneAt !== null && doneAt > (latest?.doneAt ?? 0)) {
					latest = { entry, doneAt };
				}
				if (doneAt !== null || !row) entry.justMarked = false;
			}
			if (latest) rest.start(latest.entry.workoutId, latest.entry.id, latest.doneAt);
			savedWorkoutRev = rev;
			if (dirty.size === 0 && workoutRev === rev) reported = false;
		},
	};
}

/** The finished workout: the done sets stay, every other one goes. */
function finished(name: string): Batch | null {
	if (!workout) return null;
	const kept: Unstamped<WorkoutSet>[] = [];
	const gone = [...dirty].filter((entry) => entry.removed).map((entry) => entry.id);
	const exerciseIds: string[] = [];
	for (const exerciseId of workout.exerciseIds) {
		let order = 0;
		for (const entry of setsByExercise[exerciseId] ?? []) {
			if (entry.confirmedDoneAt === null) {
				gone.push(entry.id);
				continue;
			}
			// A correction not left yet goes in with the workout.
			if (entry.leave()) mark(entry, true);
			kept.push($state.snapshot(entry.toPlain(order++, entry.confirmedDoneAt)));
		}
		if (order > 0) exerciseIds.push(exerciseId);
	}
	const record = {
		...$state.snapshot(workout),
		name: name.trim(),
		finishedAt: Date.now(),
		exerciseIds,
	};
	return {
		put: { workouts: [record], sets: kept },
		remove: { sets: gone },
		saved() {
			rest.clear();
			reset('none');
			problem = null;
			savedNotice = { id: record.id, name: record.name };
		},
	};
}

function discarded(): Batch | null {
	if (!workout) return null;
	return {
		put: {},
		remove: { workouts: [workout.id] },
		saved() {
			rest.clear();
			reset('none');
			problem = null;
		},
	};
}

/** The open workout as the phone has it. */
async function read() {
	const db = await database();
	const open = await db.openWorkout();
	if (!open) return null;
	const [sets, last] = await Promise.all([
		db.setsOf(open.id),
		Promise.all(open.exerciseIds.map(async (id) => [id, await db.lastSets(id)] as const)),
		// Starting a workout must not depend on the exercise list loading.
		open.exerciseIds.length > 0 && refreshExercises(false),
	]);
	return { open, sets, last };
}

/** Puts what was read on screen, in place of everything in memory. */
function show(data: Awaited<ReturnType<typeof read>>): void {
	loaded = true;
	if (!data) {
		if (rest.workoutId !== null) rest.clear();
		reset('none');
		return;
	}
	const { open, sets, last } = data;
	if (rest.workoutId !== null && rest.workoutId !== open.id) rest.clear();
	const grouped: Record<string, SetState[]> = {};
	for (const id of open.exerciseIds) grouped[id] = [];
	for (const row of sets) {
		grouped[row.exerciseId] ??= [];
		grouped[row.exerciseId]?.push(new SetState(row));
	}

	reset('open');
	savedNotice = null;
	seen = { id: open.id, updatedAt: open.updatedAt };
	workout = {
		id: open.id,
		name: open.name,
		startedAt: open.startedAt,
		finishedAt: open.finishedAt,
		exerciseIds: [...open.exerciseIds],
	};
	setsByExercise = grouped;
	lastSetsByExercise = Object.fromEntries(last);
}

/** Another copy of the app changed the workout: what the phone has wins over what was pending. */
async function takeOver(): Promise<void> {
	// Cleared first, so that a second time is seen as news too.
	problem = null;
	try {
		show(await read());
	} catch {
		reset('failed');
	}
	problem = { kind: 'changedElsewhere' };
}

/** The only write. It stops at the first failure, leaving everything for the next one. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
async function save(next: () => Batch | null): Promise<boolean> {
	try {
		const db = await database();
		for (let batch = next(); batch; batch = next()) {
			const updatedAt = await db.save(batch.put, batch.remove, seen);
			if (seen && updatedAt !== undefined) seen = { id: seen.id, updatedAt };
			batch.saved();
			// That one is for the person to put away.
			if (problem?.kind !== 'changedElsewhere') problem = null;
		}
		return true;
	} catch (error) {
		if (error instanceof Error && error.name === 'StaleError') {
			await takeOver();
		} else {
			for (const entry of dirty) entry.notSaved();
			if (reported) problem = { kind: 'actionFailed' };
		}
		return false;
	} finally {
		writing = null;
	}
}

/** Saves what is pending, joining the write under way if there is one. */
function write(): Promise<boolean> {
	writing ??= save(pending);
	return writing;
}

/** Finishes or discards, with no other write before it ends. */
async function close(batch: () => Batch | null, evenUnsaved = false): Promise<boolean> {
	clearUndo();
	const shown = workout;
	let saved = true;
	while (writing !== null) saved = (await writing) && saved;
	// Not one that had to be read again, which the person has not seen. Nor may finishing
	// drop a set they just marked done and that could not be saved.
	if (!shown || workout !== shown || !(saved || evenUnsaved)) return false;
	writing = save(batch);
	return writing;
}

/** Saves a change the workout screen reports when it fails. */
function change(): void {
	reported = true;
	void write();
}

/** Undoes an add the phone never got, so that trying again saves it. */
function takeOut(exerciseId: string, added: SetState[]): void {
	for (const entry of added) dirty.delete(entry);
	const current = undoItem ?? leavingUndo;
	const held = current?.kind === 'set' ? [current.set] : (current?.sets ?? []);
	if (held.length > 0 && held.every((entry) => added.includes(entry))) clearUndo();

	const rest = (setsByExercise[exerciseId] ?? []).filter((entry) => !added.includes(entry));
	if (rest.length > 0) {
		setsByExercise[exerciseId] = rest;
		renumber(rest, 0);
	} else if (workout) {
		delete setsByExercise[exerciseId];
		workout.exerciseIds = workout.exerciseIds.filter((id) => id !== exerciseId);
		workoutRev++;
	}
}

let namedFrom: readonly Exercise[] | null = null;

async function refreshExercises(preserveExisting = true): Promise<void> {
	const { loadExercises } = await import('#lib/exercises/library.ts');
	const list = await loadExercises();
	// The same array while nothing changed: then every name on screen is already right.
	if (list === namedFrom) return;
	namedFrom = list;
	const map: Record<string, Exercise> = preserveExisting ? { ...exercisesById } : {};
	for (const item of list) map[item.id] = item;
	exercisesById = map;
}

/** What a set offers, and takes when marked done with a field left empty. */
function fallbackValues(exerciseId: string, index: number): SetNumbers {
	const last = lastSetsByExercise[exerciseId];
	const lastSet = last?.[index] ?? last?.at(-1);
	const prev = index > 0 ? setsByExercise[exerciseId]?.[index - 1] : undefined;
	return {
		weight: lastSet?.weight ?? prev?.weight ?? null,
		reps: lastSet?.reps ?? prev?.reps ?? null,
		seconds: lastSet?.seconds ?? prev?.seconds ?? null,
	};
}

/** After a screen has slid in. */
const REFRESH_MS = 250;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let lastRefresh = 0;

/** Updates "Last" numbers after edits in history without touching typed values or pending writes. */
async function refreshLastSets(shown: Unstamped<Workout>): Promise<void> {
	const request = ++lastRefresh;
	const ids = [...shown.exerciseIds];
	try {
		const db = await database();
		const entries = await Promise.all(ids.map(async (id) => [id, await db.lastSets(id)] as const));
		if (request !== lastRefresh || workout !== shown || status !== 'open') return;
		const next = { ...lastSetsByExercise };
		for (const [id, sets] of entries) {
			if (workout.exerciseIds.includes(id)) next[id] = sets;
		}
		lastSetsByExercise = next;
	} catch {
		// Keep the old ones when the phone can't be read.
	}
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
function currentSet(): CurrentSet | null {
	if (status !== 'open' || !workout) return null;
	const ids = workout.exerciseIds;
	if (ids.length === 0) return null;

	let lastDoneExerciseId: string | null = null;
	let lastDoneAt = -Infinity;
	for (const id of ids) {
		for (const entry of setsByExercise[id] ?? []) {
			if (entry.confirmedDoneAt !== null && entry.confirmedDoneAt >= lastDoneAt) {
				lastDoneAt = entry.confirmedDoneAt;
				lastDoneExerciseId = id;
			}
		}
	}

	const startIdx = lastDoneExerciseId ? Math.max(0, ids.indexOf(lastDoneExerciseId)) : 0;
	for (let offset = 0; offset < ids.length; offset++) {
		const exerciseId = ids[(startIdx + offset) % ids.length];
		if (!exerciseId) continue;
		const list = setsByExercise[exerciseId] ?? [];
		const index = list.findIndex((entry) => entry.confirmedDoneAt === null);
		if (index >= 0) {
			const entry = list[index];
			if (entry) return { exerciseId, entry, index, count: list.length };
		}
	}
	return null;
}

export const workoutStore = {
	get status() {
		return status;
	},
	get loaded() {
		return loaded;
	},
	get workout() {
		return workout;
	},
	get setsByExercise() {
		return setsByExercise;
	},
	get exercisesById() {
		return exercisesById;
	},
	get savedNotice() {
		return savedNotice;
	},
	get actionError() {
		return problem?.kind ?? null;
	},
	get problem() {
		return problem;
	},
	get undoItem() {
		return undoItem;
	},
	get doneCount(): number {
		return allSets().filter((entry) => entry.confirmedDoneAt !== null).length;
	},
	get notDoneCount(): number {
		return allSets().filter((entry) => entry.confirmedDoneAt === null).length;
	},
	get current(): CurrentSet | null {
		return currentSet();
	},

	/** The first exercise just added, told once: the screen brings it into view. */
	takeAdded(): string | null {
		const id = addedId;
		addedId = null;
		return id;
	},

	dismissSavedNotice(): void {
		savedNotice = null;
	},

	retry(): Promise<boolean> {
		if (problem?.kind !== 'actionFailed') return Promise.resolve(false);
		reported = true;
		for (const id of workout?.exerciseIds ?? []) {
			for (const [index, entry] of (setsByExercise[id] ?? []).entries()) {
				if (entry.markFailed && entry.confirmedDoneAt === null) {
					workoutStore.toggleDone(entry, index);
				}
			}
		}
		return write();
	},

	/** For a screen that tells it itself. Never hides `actionFailed`. */
	dismissProblem(): void {
		if (problem?.kind !== 'actionFailed') problem = null;
	},

	load(): Promise<void> {
		if (status === 'open') {
			// Everything is on screen already, and a new screen must not wait behind these reads.
			clearTimeout(refreshTimer);
			refreshTimer = setTimeout(() => {
				if (status !== 'open' || !workout) return;
				void refreshExercises(false).catch(() => {});
				void refreshLastSets(workout);
			}, REFRESH_MS);
			return Promise.resolve();
		}
		if (loadPromise !== null) return loadPromise;

		status = 'loading';
		loadPromise = (async () => {
			try {
				show(await read());
			} catch {
				loaded = true;
				status = 'failed';
			} finally {
				loadPromise = null;
			}
		})();

		return loadPromise;
	},

	/** Loads the exercise names ahead, so that starting a routine needs no download. */
	prepare(): void {
		void refreshExercises(true).catch(() => {});
	},

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
	async start(routineId?: string): Promise<boolean> {
		if (starting || status === 'open') return false;
		starting = true;
		savedNotice = null;
		if (problem?.kind === 'startFailed') problem = null;
		let wrote = false;
		try {
			const db = await database();
			// Another copy of the app may have started one.
			if (!(await db.openWorkout())) {
				const workoutId = newId();
				let fresh: Unstamped<Workout>;
				let sets: Unstamped<WorkoutSet>[] = [];
				if (routineId !== undefined) {
					const routine = await db.get('routines', routineId);
					if (!routine) {
						problem = { kind: 'startFailed' };
						return false;
					}
					const exerciseIds: string[] = [];
					const seenIds = new Set<string>();
					for (const exercise of routine.exercises) {
						if (seenIds.has(exercise.exerciseId) || exercise.sets.length === 0) continue;
						seenIds.add(exercise.exerciseId);
						exerciseIds.push(exercise.exerciseId);
						for (const [order, set] of exercise.sets.entries()) {
							sets.push({
								id: newId(),
								workoutId,
								exerciseId: exercise.exerciseId,
								order,
								kind: set.kind,
								weight: set.weight,
								reps: set.reps,
								seconds: set.seconds,
								doneAt: null,
							});
						}
					}
					fresh = {
						id: workoutId,
						name: routine.name,
						startedAt: Date.now(),
						finishedAt: OPEN,
						exerciseIds,
					};
				} else {
					fresh = {
						id: workoutId,
						name: '',
						startedAt: Date.now(),
						finishedAt: OPEN,
						exerciseIds: [],
					};
				}
				await db.save(sets.length > 0 ? { workouts: [fresh], sets } : { workouts: [fresh] });
				wrote = true;
			}
			show(await read());
			problem = null;
			return true;
		} catch {
			if (wrote) {
				reset('failed');
				problem = null;
			} else {
				problem = { kind: 'startFailed' };
			}
			return false;
		} finally {
			starting = false;
		}
	},

	/** Adds them in this order, all or none. One that is there already stays where it is. */
	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
	async addExercise(...exercises: Exercise[]): Promise<boolean> {
		if (status !== 'open' && status !== 'none') await this.load();
		// Replaced, not changed, if the workout has to be read again from the phone.
		const shown = workout;
		if (!shown) return false;

		let last: [Exercise, WorkoutSet[]][];
		try {
			const db = await database();
			last = await Promise.all(
				exercises.map(
					async (exercise): Promise<[Exercise, WorkoutSet[]]> => [
						exercise,
						hasExercise(exercise.id) ? [] : await db.lastSets(exercise.id),
					],
				),
			);
		} catch {
			return false;
		}
		if (workout !== shown) return false;

		const added: SetState[] = [];
		for (const [{ id: exerciseId, kind }, before] of last) {
			if (hasExercise(exerciseId)) continue;
			const sets = Array.from(
				{ length: Math.max(1, before.length) },
				(_, order) =>
					new SetState({
						id: newId(),
						workoutId: shown.id,
						exerciseId,
						order,
						kind,
						weight: null,
						reps: null,
						seconds: null,
						doneAt: null,
					}),
			);
			lastSetsByExercise = { ...lastSetsByExercise, [exerciseId]: before };
			setsByExercise[exerciseId] = sets;
			workout.exerciseIds = [...workout.exerciseIds, exerciseId];
			added.push(...sets);
		}
		exercisesById = { ...exercisesById, ...Object.fromEntries(exercises.map((e) => [e.id, e])) };
		if (added.length > 0) workoutRev++;
		for (const entry of added) mark(entry);

		await write();
		// Asked of the sets themselves: a later change may have failed after this one was saved.
		// With nothing new, its own add may still have been under way, and failed.
		const ok =
			added.length > 0
				? added.some((entry) => entry.savedRev > 0)
				: workout === shown && exercises.every(({ id }) => hasExercise(id));
		if (ok) addedId = exercises[0]?.id ?? null;
		else if (workout === shown) {
			for (const { id } of exercises) {
				const mine = added.filter((entry) => entry.exerciseId === id);
				if (mine.length > 0) takeOut(id, mine);
			}
		}
		return ok;
	},

	addSet(exerciseId: string): void {
		if (!workout) return;
		const list = setsByExercise[exerciseId];
		if (!list) return;
		const entry = new SetState({
			id: newId(),
			workoutId: workout.id,
			exerciseId,
			order: list.length,
			// Like the sets already there, which the column titles are for.
			kind: list[0]?.kind ?? exercisesById[exerciseId]?.kind ?? 'weight',
			weight: null,
			reps: null,
			seconds: null,
			doneAt: null,
		});
		list.push(entry);
		mark(entry);
		change();
	},

	lastSetFor(exerciseId: string, index: number): WorkoutSet | undefined {
		return lastSetsByExercise[exerciseId]?.[index];
	},

	fallbackRowFor: fallbackValues,

	updateField(entry: SetState, field: SetField, rawValue: string): void {
		if (entry.removed || !entry.type(field, rawValue)) return;
		mark(entry, true);
		void write();
	},

	/** The set's fields were left, or may have gone without a blur. */
	leaveNumbers(entry: SetState): void {
		// Not for a set removed or read again since.
		if (!setsByExercise[entry.exerciseId]?.includes(entry) || !entry.leave()) return;
		mark(entry, true);
		void write();
	},

	toggleDone(entry: SetState, index: number): { focusField?: SetField } {
		if (entry.removed) return {};
		// A field may still be focused, with a correction not left yet.
		entry.leave();
		if (entry.confirmedDoneAt === null) {
			const focusField = entry.fill(fallbackValues(entry.exerciseId, index));
			if (focusField) {
				entry.error = 'fillFirst';
				entry.markFailed = false;
				return { focusField };
			}
			entry.desiredDoneAt = Date.now();
			entry.justMarked = true;
		} else {
			entry.desiredDoneAt = null;
			entry.justMarked = false;
		}
		entry.error = null;
		entry.markFailed = false;
		mark(entry, true);
		void write();
		return {};
	},

	removeSet(exerciseId: string, setId: string): void {
		const list = setsByExercise[exerciseId];
		const index = list?.findIndex((item) => item.id === setId) ?? -1;
		const removed = list?.[index];
		if (!list || !removed) return;

		showUndo({ kind: 'set', exerciseId, index, set: removed });
		list.splice(index, 1);
		removed.removed = true;
		mark(removed);
		renumber(list, index);
		change();
	},

	removeExercise(exerciseId: string): void {
		if (!workout) return;
		const index = workout.exerciseIds.indexOf(exerciseId);
		if (index < 0) return;
		const sets = [...(setsByExercise[exerciseId] ?? [])];

		showUndo({ kind: 'exercise', exerciseId, index, sets });
		for (const entry of sets) {
			entry.removed = true;
			mark(entry);
		}
		workout.exerciseIds = workout.exerciseIds.filter((id) => id !== exerciseId);
		delete setsByExercise[exerciseId];
		workoutRev++;
		change();
	},

	moveExercise(exerciseId: string, direction: -1 | 1): void {
		if (!workout) return;
		const next = [...workout.exerciseIds];
		const index = next.indexOf(exerciseId);
		const other = next[index + direction];
		if (index < 0 || !other) return;
		next[index] = other;
		next[index + direction] = exerciseId;
		workout.exerciseIds = next;
		workoutRev++;
		change();
	},

	undo(): { focusExerciseId: string; focusSetId?: string } | null {
		const item = undoItem ?? leavingUndo;
		if (!item || !workout) return null;
		const { exerciseId } = item;
		if (item.kind === 'set' && !setsByExercise[exerciseId]) return null;
		clearUndo();

		if (!hasExercise(exerciseId)) {
			const ids = [...workout.exerciseIds];
			ids.splice(item.index, 0, exerciseId);
			workout.exerciseIds = ids;
			workoutRev++;
		}
		setsByExercise[exerciseId] ??= [];
		// The exercise may have been added again meanwhile: the restored sets go before the new ones.
		const list = setsByExercise[exerciseId];
		const restored = item.kind === 'set' ? [item.set] : item.sets;
		const at = item.kind === 'set' ? Math.min(item.index, list.length) : 0;
		list.splice(at, 0, ...restored);
		for (const entry of restored) entry.removed = false;
		renumber(list, at);
		change();
		return item.kind === 'set'
			? { focusExerciseId: exerciseId, focusSetId: item.set.id }
			: { focusExerciseId: exerciseId };
	},

	finish(name: string): Promise<boolean> {
		return close(() => finished(name));
	},

	discard(): Promise<boolean> {
		return close(discarded, true);
	},
};
