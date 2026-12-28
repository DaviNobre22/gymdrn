import { newId } from '#lib/db/database.ts';
import { database } from '#lib/db/index.ts';
import {
	type Changes,
	OPEN,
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
export type ActionError = 'startFailed' | 'actionFailed' | null;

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

	constructor(data: Unstamped<WorkoutSet>, texts?: [string, string, string, string]) {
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
		if (texts) {
			[this.weightText, this.repsText, this.minutesText, this.secondsText] = texts;
		} else {
			this.syncTextsFromSaved();
		}
	}

	syncTextsFromSaved(): void {
		if (this.kind === 'weight') {
			this.weightText = this.weight !== null ? formatWeight(this.weight, i18n.language) : '';
			this.repsText = this.reps !== null ? String(this.reps) : '';
		} else if (this.kind === 'reps') {
			this.repsText = this.reps !== null ? String(this.reps) : '';
		} else if (this.seconds !== null) {
			const parts = splitTime(this.seconds);
			this.minutesText = parts.minutes;
			this.secondsText = parts.seconds;
		} else {
			this.minutesText = '';
			this.secondsText = '';
		}
	}

	toPlain(order = this.order, doneAt = this.desiredDoneAt): Unstamped<WorkoutSet> {
		return {
			id: this.id,
			workoutId: this.workoutId,
			exerciseId: this.exerciseId,
			order,
			kind: this.kind,
			weight: this.weight,
			reps: this.reps,
			seconds: this.seconds,
			doneAt,
		};
	}

	snapshot(): SetSnapshot {
		return {
			data: this.toPlain(),
			texts: [this.weightText, this.repsText, this.minutesText, this.secondsText],
		};
	}
}

interface SetSnapshot {
	data: Unstamped<WorkoutSet>;
	texts: [string, string, string, string];
}

export type UndoItem =
	| { kind: 'set'; exerciseId: string; index: number; set: SetSnapshot }
	| { kind: 'exercise'; exerciseId: string; index: number; sets: SetSnapshot[] };

interface WriteExtras {
	workout?: Unstamped<Workout>;
	sets?: Unstamped<WorkoutSet>[];
	removeSets?: string[];
	removeWorkoutId?: string;
	errorSetId?: string;
	revertDoneAt?: number | null;
	reportActionError?: boolean;
}

let status = $state<WorkoutStatus>('idle');
let workout = $state<Unstamped<Workout> | null>(null);
let setsByExercise = $state<Record<string, SetState[]>>({});
let lastSetsByExercise = $state.raw<Record<string, WorkoutSet[]>>({});
let exercisesById = $state.raw<Record<string, Exercise>>({});
let savedNotice = $state(false);
let actionError = $state<ActionError>(null);
let undoItem = $state.raw<UndoItem | null>(null);

let undoTimer: ReturnType<typeof setTimeout> | null = null;
let loadPromise: Promise<void> | null = null;
let starting = false;

const setIndex = new Map<string, SetState>();
const dirtySets = new Set<string>();
const removedSets = new Set<string>();
let dirtyWorkout = false;
let workoutRev = 0;

let activeWrite: Promise<boolean> | null = null;
let pendingErrorSetId: string | undefined;
let pendingRevertDoneAt: number | null | undefined;
let pendingActionError = false;

function hasDirty(): boolean {
	return dirtySets.size > 0 || removedSets.size > 0 || dirtyWorkout;
}

function plainWorkout(): Unstamped<Workout> | null {
	if (!workout) return null;
	return {
		id: workout.id,
		name: workout.name,
		startedAt: workout.startedAt,
		finishedAt: workout.finishedAt,
		exerciseIds: [...$state.snapshot(workout.exerciseIds)],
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
	removedSets.clear();
	dirtyWorkout = false;
	pendingErrorSetId = undefined;
	pendingRevertDoneAt = undefined;
	pendingActionError = false;
	actionError = null;
	savedNotice = showSaved;
	status = nextStatus;
}

function markSetDirty(entry: SetState): void {
	entry.rev++;
	dirtySets.add(entry.id);
}

function markWorkoutDirty(): void {
	workoutRev++;
	dirtyWorkout = true;
}

async function saveOnce(extras?: WriteExtras): Promise<boolean> {
	const put: Changes = {};
	const capturedEntries: SetState[] = [];
	const capturedRevs: number[] = [];
	const capturedDoneAt: (number | null)[] = [];
	const capturedWorkoutRev = dirtyWorkout && !extras?.workout ? workoutRev : -1;
	const capturedRemoved = [...removedSets];
	const errorSetId = extras?.errorSetId ?? pendingErrorSetId;
	const revertDoneAt = extras?.errorSetId ? extras.revertDoneAt : pendingRevertDoneAt;
	const reportActionError = extras?.reportActionError ?? pendingActionError;

	if (!extras?.errorSetId) {
		pendingErrorSetId = undefined;
		pendingRevertDoneAt = undefined;
		pendingActionError = false;
	}

	if (extras?.removeWorkoutId) {
		try {
			const db = await database();
			await db.save({}, { workouts: [extras.removeWorkoutId] });
			return true;
		} catch {
			return false;
		}
	}

	const putSets: Unstamped<WorkoutSet>[] = [];
	const overrideSetIds = new Set(extras?.sets?.map((s) => s.id));
	const removeSetIds = new Set(extras?.removeSets);
	for (const id of capturedRemoved) removeSetIds.add(id);

	if (extras?.sets) {
		for (const row of extras.sets) {
			if (!removeSetIds.has(row.id)) putSets.push(row);
		}
	}
	for (const id of dirtySets) {
		if (overrideSetIds.has(id) || removeSetIds.has(id)) continue;
		const entry = setIndex.get(id);
		if (!entry) {
			dirtySets.delete(id);
			continue;
		}
		const plain = $state.snapshot(entry.toPlain());
		capturedEntries.push(entry);
		capturedRevs.push(entry.rev);
		capturedDoneAt.push(plain.doneAt);
		putSets.push(plain);
	}
	if (putSets.length > 0) put.sets = putSets;

	if (extras?.workout) {
		put.workouts = [extras.workout];
	} else if (dirtyWorkout) {
		const snap = plainWorkout();
		if (snap) put.workouts = [snap];
		else dirtyWorkout = false;
	}

	const allRemoved = [...removeSetIds];
	if (!put.sets && !put.workouts && allRemoved.length === 0) return true;

	try {
		const db = await database();
		await db.save(put, allRemoved.length > 0 ? { sets: allRemoved } : undefined);

		for (let i = 0; i < capturedEntries.length; i++) {
			const entry = capturedEntries[i];
			if (!entry) continue;
			entry.confirmedDoneAt = capturedDoneAt[i] ?? null;
			if (entry.rev === capturedRevs[i]) {
				dirtySets.delete(entry.id);
				if (entry.error === 'saveFailed') entry.error = null;
			}
		}
		for (const id of capturedRemoved) removedSets.delete(id);
		if (capturedWorkoutRev >= 0 && workoutRev === capturedWorkoutRev) {
			dirtyWorkout = false;
		}
		actionError = null;
		return true;
	} catch {
		if (errorSetId) {
			const target = setIndex.get(errorSetId);
			if (target) {
				target.error = 'saveFailed';
				if (revertDoneAt !== undefined) {
					const idx = capturedEntries.indexOf(target);
					if (idx === -1 || target.rev === capturedRevs[idx]) {
						target.desiredDoneAt = revertDoneAt;
					}
				}
			}
		} else if (reportActionError) {
			actionError = 'actionFailed';
		}
		return false;
	}
}

function write(extras?: WriteExtras): Promise<boolean> {
	if (extras?.errorSetId) {
		pendingErrorSetId = extras.errorSetId;
		pendingRevertDoneAt = extras.revertDoneAt;
	} else if (extras?.reportActionError) {
		pendingActionError = true;
	}

	if (activeWrite) return activeWrite;

	const run = (async () => {
		try {
			if (extras?.workout || extras?.sets || extras?.removeSets || extras?.removeWorkoutId) {
				const ok = await saveOnce(extras);
				if (!ok) return false;
				while (hasDirty()) {
					if (!(await saveOnce())) return false;
				}
				return true;
			}
			while (hasDirty()) {
				if (!(await saveOnce())) return false;
			}
			return true;
		} finally {
			activeWrite = null;
		}
	})();

	activeWrite = run;
	return run;
}

async function waitForWrite(): Promise<void> {
	while (activeWrite) await activeWrite;
}

async function refreshExercises(preserveExisting = true): Promise<void> {
	const { loadExercises } = await import('#lib/exercises/library.ts');
	const list = await loadExercises();
	const map: Record<string, Exercise> = preserveExisting ? { ...exercisesById } : {};
	for (const item of list) map[item.id] = item;
	exercisesById = map;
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
	const prev = index > 0 ? setsByExercise[exerciseId]?.[index - 1] : undefined;
	return {
		weight: last?.weight ?? prev?.weight ?? null,
		reps: last?.reps ?? prev?.reps ?? null,
		seconds: last?.seconds ?? prev?.seconds ?? null,
	};
}

function hasValidFields(entry: SetState): boolean {
	if (entry.kind === 'weight') {
		return (
			typeof parseWeight(entry.weightText) === 'number' &&
			typeof parseReps(entry.repsText) === 'number'
		);
	}
	if (entry.kind === 'reps') return typeof parseReps(entry.repsText) === 'number';
	return typeof parseTime(entry.minutesText, entry.secondsText) === 'number';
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

	load(): Promise<void> {
		if (status === 'open') {
			void refreshExercises(false).catch(() => {});
			return Promise.resolve();
		}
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

				const lastMap: Record<string, WorkoutSet[]> = {};
				for (const [id, list] of lastEntries) lastMap[id] = list;
				lastSetsByExercise = lastMap;

				const grouped: Record<string, SetState[]> = {};
				for (const id of open.exerciseIds) grouped[id] = [];
				setIndex.clear();
				for (const row of sets) {
					const entry = new SetState(row);
					setIndex.set(entry.id, entry);
					let list = grouped[row.exerciseId];
					if (!list) {
						list = [];
						grouped[row.exerciseId] = list;
					}
					list.push(entry);
				}

				dirtySets.clear();
				removedSets.clear();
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
		if (starting || status === 'open') return false;
		starting = true;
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
			removedSets.clear();
			dirtyWorkout = false;
			status = 'open';
			return true;
		} catch {
			actionError = 'startFailed';
			return false;
		} finally {
			starting = false;
		}
	},

	async addExercise(exercise: Exercise): Promise<boolean> {
		if (status === 'idle' || status === 'loading') await this.load();
		if (!workout) return false;
		if (workout.exerciseIds.includes(exercise.id)) {
			exercisesById = { ...exercisesById, [exercise.id]: exercise };
			return true;
		}

		try {
			const db = await database();
			const [last] = await Promise.all([db.lastSets(exercise.id), refreshExercises(true)]);
			await waitForWrite();
			if (!workout) return false;
			if (workout.exerciseIds.includes(exercise.id)) {
				exercisesById = { ...exercisesById, [exercise.id]: exercise };
				return true;
			}

			const count = Math.max(1, last.length);
			const newSets: SetState[] = [];
			for (let order = 0; order < count; order++) {
				newSets.push(
					new SetState({
						id: newId(),
						workoutId: workout.id,
						exerciseId: exercise.id,
						order,
						kind: exercise.kind,
						weight: null,
						reps: null,
						seconds: null,
						doneAt: null,
					}),
				);
			}

			const base = plainWorkout();
			if (!base) return false;
			const baseWorkoutRev = workoutRev;
			const nextWorkout: Unstamped<Workout> = {
				...base,
				exerciseIds: [...base.exerciseIds, exercise.id],
			};

			const ok = await write({
				workout: nextWorkout,
				sets: newSets.map((s) => s.toPlain()),
			});
			if (!ok || !workout) return false;

			exercisesById = { ...exercisesById, [exercise.id]: exercise };
			for (const entry of newSets) setIndex.set(entry.id, entry);
			setsByExercise[exercise.id] = newSets;
			lastSetsByExercise = { ...lastSetsByExercise, [exercise.id]: last };
			workout.exerciseIds = [...workout.exerciseIds, exercise.id];
			if (workoutRev === baseWorkoutRev) dirtyWorkout = false;
			return true;
		} catch {
			return false;
		}
	},

	addSet(exerciseId: string): void {
		if (!workout) return;
		const list = setsByExercise[exerciseId];
		if (!list) return;
		const kind = exercisesById[exerciseId]?.kind ?? list[0]?.kind ?? 'weight';
		const entry = new SetState({
			id: newId(),
			workoutId: workout.id,
			exerciseId,
			order: list.length,
			kind,
			weight: null,
			reps: null,
			seconds: null,
			doneAt: null,
		});
		setIndex.set(entry.id, entry);
		list.push(entry);
		markSetDirty(entry);
		void write({ reportActionError: true });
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
			void write({ errorSetId: entry.id });
			return;
		}

		let changed = false;
		if (entry.kind === 'weight') {
			const w = parseWeight(entry.weightText);
			const r = parseReps(entry.repsText);
			if (w !== undefined && w !== entry.weight) {
				entry.weight = w;
				changed = true;
			}
			if (r !== undefined && r !== entry.reps) {
				entry.reps = r;
				changed = true;
			}
		} else if (entry.kind === 'reps') {
			const r = parseReps(entry.repsText);
			if (r !== undefined && r !== entry.reps) {
				entry.reps = r;
				changed = true;
			}
		} else {
			const s = parseTime(entry.minutesText, entry.secondsText);
			if (s !== undefined && s !== entry.seconds) {
				entry.seconds = s;
				changed = true;
			}
		}

		if (entry.error === 'fillFirst' && hasValidFields(entry)) entry.error = null;
		if (changed) {
			markSetDirty(entry);
			void write({ errorSetId: entry.id });
		}
	},

	restoreInvalidDraft(entry: SetState): void {
		if (entry.confirmedDoneAt === null && entry.desiredDoneAt === null) return;
		if (entry.kind === 'weight') {
			if (typeof parseWeight(entry.weightText) !== 'number') {
				entry.weightText = entry.weight !== null ? formatWeight(entry.weight, i18n.language) : '';
			}
			if (typeof parseReps(entry.repsText) !== 'number') {
				entry.repsText = entry.reps !== null ? String(entry.reps) : '';
			}
		} else if (entry.kind === 'reps') {
			if (typeof parseReps(entry.repsText) !== 'number') {
				entry.repsText = entry.reps !== null ? String(entry.reps) : '';
			}
		} else if (typeof parseTime(entry.minutesText, entry.secondsText) !== 'number') {
			entry.syncTextsFromSaved();
		}
	},

	toggleDone(entry: SetState, index: number): { focusField?: SetField } {
		const previousDoneAt = entry.confirmedDoneAt;
		if (previousDoneAt !== null) {
			entry.desiredDoneAt = null;
			entry.error = null;
			markSetDirty(entry);
			void write({ errorSetId: entry.id, revertDoneAt: previousDoneAt });
			return {};
		}

		const fail = (focusField: SetField) => {
			entry.error = 'fillFirst';
			return { focusField };
		};
		const fallback = getFallbackValues(entry.exerciseId, index);
		if (entry.kind === 'weight') {
			const rawW = parseWeight(entry.weightText);
			const rawR = parseReps(entry.repsText);
			if (rawW === undefined) return fail('weight');
			if (rawR === undefined) return fail('reps');
			const w = rawW ?? fallback.weight;
			const r = rawR ?? fallback.reps;
			if (w === null) return fail('weight');
			if (r === null) return fail('reps');
			entry.weight = w;
			entry.reps = r;
			if (rawW === null) entry.weightText = formatWeight(w, i18n.language);
			if (rawR === null) entry.repsText = String(r);
		} else if (entry.kind === 'reps') {
			const rawR = parseReps(entry.repsText);
			if (rawR === undefined) return fail('reps');
			const r = rawR ?? fallback.reps;
			if (r === null) return fail('reps');
			entry.reps = r;
			if (rawR === null) entry.repsText = String(r);
		} else {
			const rawS = parseTime(entry.minutesText, entry.secondsText);
			if (rawS === undefined) {
				const minText = entry.minutesText.trim();
				return fail(minText !== '' && !/^\d+$/.test(minText) ? 'minutes' : 'seconds');
			}
			const s = rawS ?? fallback.seconds;
			if (s === null) return fail('minutes');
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
		void write({ errorSetId: entry.id, revertDoneAt: previousDoneAt });
		return {};
	},

	removeSet(exerciseId: string, setId: string): void {
		const list = setsByExercise[exerciseId];
		if (!list) return;
		const index = list.findIndex((item) => item.id === setId);
		const removed = list[index];
		if (!removed) return;

		showUndo({ kind: 'set', exerciseId, index, set: removed.snapshot() });
		list.splice(index, 1);
		setIndex.delete(setId);
		dirtySets.delete(setId);
		removedSets.add(setId);
		for (let i = index; i < list.length; i++) {
			const item = list[i];
			if (!item) continue;
			item.order = i;
			markSetDirty(item);
		}
		void write({ reportActionError: true });
	},

	removeExercise(exerciseId: string): void {
		if (!workout) return;
		const index = workout.exerciseIds.indexOf(exerciseId);
		if (index < 0) return;
		const list = setsByExercise[exerciseId] ?? [];

		showUndo({ kind: 'exercise', exerciseId, index, sets: list.map((s) => s.snapshot()) });
		for (const entry of list) {
			setIndex.delete(entry.id);
			dirtySets.delete(entry.id);
			removedSets.add(entry.id);
		}
		const nextIds = [...workout.exerciseIds];
		nextIds.splice(index, 1);
		workout.exerciseIds = nextIds;
		delete setsByExercise[exerciseId];
		markWorkoutDirty();
		void write({ reportActionError: true });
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
		void write({ reportActionError: true });
	},

	undo(): { focusExerciseId: string; focusSetId?: string } | null {
		const item = undoItem;
		if (!item || !workout) return null;
		clearUndo();

		if (item.kind === 'set') {
			const list = setsByExercise[item.exerciseId];
			if (!list) return null;
			const restored = new SetState(item.set.data, item.set.texts);
			restored.confirmedDoneAt = null;
			removedSets.delete(restored.id);
			const at = Math.min(item.index, list.length);
			list.splice(at, 0, restored);
			setIndex.set(restored.id, restored);
			for (let i = at; i < list.length; i++) {
				const entry = list[i];
				if (!entry) continue;
				entry.order = i;
				markSetDirty(entry);
			}
			void write({ reportActionError: true });
			return { focusExerciseId: item.exerciseId, focusSetId: restored.id };
		}

		const nextIds = [...workout.exerciseIds];
		if (!nextIds.includes(item.exerciseId)) {
			nextIds.splice(Math.min(item.index, nextIds.length), 0, item.exerciseId);
			workout.exerciseIds = nextIds;
			markWorkoutDirty();
		}
		const restoredSets: SetState[] = [];
		for (let i = 0; i < item.sets.length; i++) {
			const snap = item.sets[i];
			if (!snap) continue;
			const entry = new SetState({ ...snap.data, order: i }, snap.texts);
			entry.confirmedDoneAt = null;
			removedSets.delete(entry.id);
			setIndex.set(entry.id, entry);
			markSetDirty(entry);
			restoredSets.push(entry);
		}
		setsByExercise[item.exerciseId] = restoredSets;
		void write({ reportActionError: true });
		return { focusExerciseId: item.exerciseId };
	},

	async finish(name: string): Promise<boolean> {
		clearUndo();
		await waitForWrite();
		if (!workout) return false;

		const keptSets: Unstamped<WorkoutSet>[] = [];
		const removeSets: string[] = [...removedSets];
		const keptExerciseIds: string[] = [];

		for (const exerciseId of workout.exerciseIds) {
			let order = 0;
			for (const entry of setsByExercise[exerciseId] ?? []) {
				if (entry.confirmedDoneAt !== null) {
					keptSets.push($state.snapshot(entry.toPlain(order++, entry.confirmedDoneAt)));
				} else {
					removeSets.push(entry.id);
				}
			}
			if (order > 0) keptExerciseIds.push(exerciseId);
		}

		const finished: Unstamped<Workout> = {
			id: workout.id,
			name: name.trim(),
			startedAt: workout.startedAt,
			finishedAt: Date.now(),
			exerciseIds: keptExerciseIds,
		};

		const ok = await write({ workout: finished, sets: keptSets, removeSets });
		if (!ok) return false;
		resetState('none', true);
		return true;
	},

	async discard(): Promise<boolean> {
		clearUndo();
		await waitForWrite();
		if (!workout) return false;
		const ok = await write({ removeWorkoutId: workout.id });
		if (!ok) return false;
		resetState('none', false);
		return true;
	},
};
