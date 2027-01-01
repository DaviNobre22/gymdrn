import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import { type Database, OPEN, type Workout } from '#lib/db/types.ts';
import type { Exercise } from '#lib/exercises/types.ts';
import { parseReps, parseTime, parseWeight } from './values.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => phone.database }));

type Store = typeof import('./store.svelte.ts')['workoutStore'];
type Rest = typeof import('./rest.svelte.ts')['rest'];

let store: Store;
let rest: Rest;
let real: Database;
let count = 0;
let saving = 0;
let failing: () => boolean;
let held: Promise<void> | undefined;
let release: () => void;

beforeEach(async () => {
	real = await openDatabase(`store-${++count}`);
	failing = () => false;
	held = undefined;
	// A test that failed may have left a write held for ever.
	saving = 0;
	phone.database = {
		...real,
		save: async (...args: Parameters<Database['save']>) => {
			saving++;
			try {
				const fail = failing();
				await held;
				if (fail) throw new Error('The phone is full');
				return await real.save(...args);
			} finally {
				saving--;
			}
		},
	} satisfies Database;
	vi.resetModules();
	store = (await import('./store.svelte.ts')).workoutStore;
	({ rest } = await import('./rest.svelte.ts'));
	await store.load();
	await store.start();
});

afterEach(() => real.close());

function hold(): void {
	held = new Promise((resolve) => {
		release = () => {
			held = undefined;
			resolve();
		};
	});
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

async function settled(): Promise<void> {
	for (let quiet = 0; quiet < 30; quiet = saving === 0 ? quiet + 1 : 0) await turn();
}

const exercise = (id: string): Exercise => ({
	id,
	en: id,
	pt: id,
	kind: 'weight',
	equipment: null,
	primary: [],
	secondary: [],
	custom: false,
});

function entry(exerciseId: string, index = 0) {
	const found = store.setsByExercise[exerciseId]?.[index];
	if (!found) throw new Error(`No set ${index} of ${exerciseId}`);
	return found;
}

function fill(exerciseId: string, index = 0): void {
	store.updateField(entry(exerciseId, index), 'weight', '80');
	store.updateField(entry(exerciseId, index), 'reps', '8');
}

/** Read past the app's own code, which has no way to list every workout. */
function allWorkouts(): Promise<Workout[]> {
	return new Promise((resolve, reject) => {
		const opening = indexedDB.open(`store-${count}`);
		opening.onerror = () => reject(opening.error);
		opening.onsuccess = () => {
			const db = opening.result;
			const rows = db.transaction('workouts').objectStore('workouts').getAll();
			rows.onerror = () => reject(rows.error);
			rows.onsuccess = () => {
				db.close();
				resolve(rows.result as Workout[]);
			};
		};
	});
}

async function saved() {
	const workouts = (await allWorkouts()).filter((row) => row.deletedAt === null);
	const [workout] = workouts;
	return { workouts, workout, sets: workout ? await real.setsOf(workout.id) : [] };
}

/** The rest, but for the second it may lose while a test runs. */
function localRest() {
	return { active: rest.active, long: rest.left > 50, short: rest.left <= 60 };
}

/** What the screen shows, in the form the phone keeps it. */
function shown() {
	const ids = [...(store.workout?.exerciseIds ?? [])];
	const sets = ids.flatMap((id) =>
		(store.setsByExercise[id] ?? []).map((set) => ({
			id: set.id,
			exerciseId: id,
			order: set.order,
			weight: set.weight,
			reps: set.reps,
			seconds: set.seconds,
			doneAt: set.confirmedDoneAt,
		})),
	);
	return { ids, sets: sets.sort((a, b) => a.id.localeCompare(b.id)) };
}

async function kept() {
	const { workout, sets } = await saved();
	return {
		ids: workout?.exerciseIds,
		sets: sets
			.map(({ id, exerciseId, order, weight, reps, seconds, doneAt }) => ({
				id,
				exerciseId,
				order,
				weight,
				reps,
				seconds,
				doneAt,
			}))
			.sort((a, b) => a.id.localeCompare(b.id)),
	};
}

test('a workout finished after a change that failed stays finished', async () => {
	await store.addExercise(exercise('squat'));
	await store.addExercise(exercise('bench'));
	fill('squat');
	store.toggleDone(entry('squat'), 0);
	await settled();
	failing = () => true;
	store.moveExercise('bench', -1);
	fill('bench');
	await settled();
	failing = () => false;
	expect(await store.finish('Legs')).toBe(true);
	await settled();
	const { workout, sets } = await saved();
	expect(workout).toMatchObject({ name: 'Legs', exerciseIds: ['squat'] });
	expect(workout?.finishedAt).not.toBe(OPEN);
	expect(sets).toMatchObject([{ exerciseId: 'squat', weight: 80, reps: 8 }]);
	expect(await real.openWorkout()).toBeUndefined();
});

test('a workout discarded after a change that failed is gone', async () => {
	await store.addExercise(exercise('squat'));
	await store.addExercise(exercise('bench'));
	failing = () => true;
	store.moveExercise('bench', -1);
	fill('bench');
	await settled();
	failing = () => false;
	expect(await store.discard()).toBe(true);
	await settled();
	expect((await saved()).workouts).toEqual([]);
	expect(await real.openWorkout()).toBeUndefined();
});

test('an exercise added after a change that failed is kept', async () => {
	await store.addExercise(exercise('squat'));
	await store.addExercise(exercise('bench'));
	failing = () => true;
	store.moveExercise('bench', -1);
	await settled();
	failing = () => false;
	expect(await store.addExercise(exercise('row'))).toBe(true);
	await settled();
	expect((await saved()).workout?.exerciseIds).toEqual(['bench', 'squat', 'row']);
	expect(await kept()).toEqual(shown());
});

test('several exercises are added in one go, in the order given, and shown from the first', async () => {
	await store.addExercise(exercise('squat'));
	const writes = vi.spyOn(phone.database as Database, 'save');
	expect(await store.addExercise(exercise('row'), exercise('squat'), exercise('bench'))).toBe(true);
	expect(writes).toHaveBeenCalledTimes(1);
	expect(store.takeAdded()).toBe('row');
	expect((await saved()).workout?.exerciseIds).toEqual(['squat', 'row', 'bench']);
	expect(await kept()).toEqual(shown());
});

test('several exercises that could not be saved are all taken out, and can be tried again', async () => {
	await store.addExercise(exercise('squat'));
	failing = () => true;
	expect(await store.addExercise(exercise('row'), exercise('bench'))).toBe(false);
	expect(store.workout?.exerciseIds).toEqual(['squat']);
	failing = () => false;
	expect(await store.addExercise(exercise('row'), exercise('bench'))).toBe(true);
	expect((await saved()).workout?.exerciseIds).toEqual(['squat', 'row', 'bench']);
	expect(await kept()).toEqual(shown());
});

test('changes made while an exercise is being added are kept, and so is the exercise', async () => {
	await store.addExercise(exercise('squat'));
	await store.addExercise(exercise('bench'));
	hold();
	const adding = store.addExercise(exercise('row'));
	await vi.waitFor(() => expect(saving).toBe(1));
	store.removeExercise('squat');
	release();
	expect(await adding).toBe(true);
	await settled();
	expect((await saved()).workout?.exerciseIds).toEqual(['bench', 'row']);
	expect(await kept()).toEqual(shown());
});

test('every set marked done that was not saved says so', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	store.addSet('squat');
	for (const index of [0, 1, 2]) fill('squat', index);
	await settled();
	hold();
	failing = () => true;
	for (const index of [0, 1, 2]) store.toggleDone(entry('squat', index), index);
	release();
	await settled();
	for (const index of [0, 1, 2]) {
		expect(entry('squat', index)).toMatchObject({ confirmedDoneAt: null, error: 'saveFailed' });
	}
	// None of them may turn done later on its own, after the screen said it was not saved.
	failing = () => false;
	store.addSet('squat');
	await settled();
	expect((await saved()).sets.filter((set) => set.doneAt !== null)).toEqual([]);
	store.toggleDone(entry('squat', 1), 1);
	await settled();
	expect(entry('squat', 1)).toMatchObject({ error: null });
	expect((await saved()).sets.filter((set) => set.doneAt !== null)).toHaveLength(1);
});

test('an edit waiting behind a write that fails is saved or says it was not', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	await settled();
	hold();
	let first = true;
	failing = () => {
		const fail = first;
		first = false;
		return fail;
	};
	store.updateField(entry('squat', 0), 'reps', '5');
	await vi.waitFor(() => expect(saving).toBe(1));
	store.updateField(entry('squat', 1), 'reps', '6');
	release();
	await settled();
	const rows = (await saved()).sets;
	for (const index of [0, 1]) {
		const set = entry('squat', index);
		const row = rows.find((item) => item.id === set.id);
		expect(row?.reps === set.reps || set.error === 'saveFailed').toBe(true);
	}
});

/** The app open a second time, on the same phone. */
async function secondCopy(): Promise<Store> {
	vi.resetModules();
	const other = (await import('./store.svelte.ts')).workoutStore;
	await other.load();
	return other;
}

test('a copy of the app left open can not reopen or remove a finished workout', async () => {
	await store.addExercise(exercise('squat'));
	fill('squat');
	store.toggleDone(entry('squat'), 0);
	await settled();
	const adding = await secondCopy();
	const discarding = await secondCopy();
	const editing = await secondCopy();
	expect(await store.finish('Legs')).toBe(true);
	await settled();
	const before = await saved();

	expect(await adding.addExercise(exercise('bench'))).toBe(false);
	expect(await discarding.discard()).toBe(false);
	editing.addSet('squat');
	await settled();
	expect(await saved()).toEqual(before);
	expect(await real.openWorkout()).toBeUndefined();
	for (const copy of [adding, discarding, editing]) {
		expect(copy).toMatchObject({ status: 'none', actionError: 'changedElsewhere' });
	}
});

test('a copy of the app left open can not finish without the sets done in the other', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	fill('squat', 0);
	store.toggleDone(entry('squat', 0), 0);
	await settled();
	const other = await secondCopy();
	fill('squat', 1);
	store.toggleDone(entry('squat', 1), 1);
	await settled();

	expect(await other.finish('')).toBe(false);
	await settled();
	expect(other).toMatchObject({ status: 'open', actionError: 'changedElsewhere', doneCount: 2 });
	expect((await saved()).workout?.finishedAt).toBe(OPEN);
	expect(await other.finish('')).toBe(true);
	expect((await saved()).sets).toHaveLength(2);
});

test('starting where a workout is already open opens that one', async () => {
	const other = await secondCopy();
	await store.discard();
	await other.discard();
	expect(other.status).toBe('none');
	await store.start();
	await store.addExercise(exercise('squat'));
	await other.start();
	expect(other.workout?.exerciseIds).toEqual(['squat']);
	expect((await saved()).workouts).toHaveLength(1);
});

test('a set added to an exercise is of the kind its other sets are', async () => {
	await store.addExercise(exercise('squat'));
	// Its type was changed in the library meanwhile.
	await store.addExercise({ ...exercise('squat'), kind: 'time' });
	store.addSet('squat');
	expect(entry('squat', 1).kind).toBe('weight');
	store.removeSet('squat', entry('squat', 1).id);
	store.removeSet('squat', entry('squat', 0).id);
	store.addSet('squat');
	expect(entry('squat', 0).kind).toBe('time');
});

test('finishing stops when the set just marked done could not be saved', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	for (const index of [0, 1]) fill('squat', index);
	store.toggleDone(entry('squat', 0), 0);
	await settled();
	hold();
	let first = true;
	failing = () => {
		const fail = first;
		first = false;
		return fail;
	};
	store.toggleDone(entry('squat', 1), 1);
	await vi.waitFor(() => expect(saving).toBe(1));
	const finishing = store.finish('');
	release();
	expect(await finishing).toBe(false);
	expect(store.status).toBe('open');
	expect(entry('squat', 1)).toMatchObject({ confirmedDoneAt: null, error: 'saveFailed' });
	expect(await store.finish('')).toBe(true);
});

test('discarding goes on when the change before it could not be saved', async () => {
	await store.addExercise(exercise('squat'));
	hold();
	let first = true;
	failing = () => {
		const fail = first;
		first = false;
		return fail;
	};
	store.addSet('squat');
	await vi.waitFor(() => expect(saving).toBe(1));
	const discarding = store.discard();
	release();
	expect(await discarding).toBe(true);
	expect((await saved()).workouts).toEqual([]);
});

test('a set marked done with nothing typed takes the numbers it was offering', async () => {
	await store.addExercise(exercise('squat'));
	fill('squat');
	store.toggleDone(entry('squat'), 0);
	await settled();
	await store.finish('');
	await store.start();
	// Last time it was done with a weight: there is no time to offer.
	await store.addExercise({ ...exercise('squat'), kind: 'time' });
	store.updateField(entry('squat'), 'minutes', '1');
	store.toggleDone(entry('squat'), 0);
	store.addSet('squat');
	const offered = store.fallbackRowFor('squat', 1)?.seconds ?? null;
	store.toggleDone(entry('squat', 1), 1);
	await settled();
	expect(entry('squat', 1).seconds).toBe(offered);
	expect(entry('squat', 1).confirmedDoneAt !== null).toBe(offered !== null);
});

type Entry = ReturnType<typeof entry>;

const numbers = ({ weight, reps, seconds }: Entry) => ({ weight, reps, seconds });

/** What a done set must have after its numbers were left: what can be read, else what it had. */
function afterLeaving(set: Entry) {
	const had = numbers(set);
	if (set.kind === 'time') {
		const full = set.minutesText.trim() !== '' && set.secondsText.trim() !== '';
		return {
			...had,
			seconds: (full && parseTime(set.minutesText, set.secondsText)) || had.seconds,
		};
	}
	const weight = set.kind === 'weight' ? (parseWeight(set.weightText) ?? had.weight) : had.weight;
	return { ...had, weight, reps: parseReps(set.repsText) ?? had.reps };
}

/** What its fields say, as numbers. */
function written(set: Entry) {
	return {
		weight: set.kind === 'weight' ? parseWeight(set.weightText) : null,
		reps: set.kind === 'time' ? null : parseReps(set.repsText),
		seconds: set.kind === 'time' ? parseTime(set.minutesText, set.secondsText) : null,
	};
}

test('a done set changes only when its numbers are left', async () => {
	await store.addExercise(exercise('squat'));
	fill('squat');
	store.toggleDone(entry('squat'), 0);
	await settled();
	const before = await kept();
	store.updateField(entry('squat'), 'weight', '8');
	store.updateField(entry('squat'), 'reps', '');
	await settled();
	expect(await kept()).toEqual(before);
	store.updateField(entry('squat'), 'weight', '85');
	store.leaveNumbers(entry('squat'));
	await settled();
	expect((await saved()).sets).toMatchObject([{ weight: 85, reps: 8 }]);
	expect(entry('squat')).toMatchObject({ weightText: '85', repsText: '8' });
});

test('a correction not left yet is taken when the workout is finished or the mark removed', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	for (const index of [0, 1]) {
		fill('squat', index);
		store.toggleDone(entry('squat', index), index);
	}
	await settled();
	store.updateField(entry('squat', 0), 'weight', '85');
	store.toggleDone(entry('squat', 0), 0);
	await settled();
	expect((await saved()).sets[0]).toMatchObject({ weight: 85, doneAt: null });
	store.toggleDone(entry('squat', 0), 0);
	await settled();
	store.updateField(entry('squat', 0), 'weight', '');
	store.updateField(entry('squat', 1), 'weight', '90');
	expect(await store.finish('')).toBe(true);
	expect((await saved()).sets.map(({ weight }) => weight)).toEqual([85, 90]);
});

test('the rest starts when the phone has the set, counted from when it was done', async () => {
	await store.addExercise(exercise('squat'));
	fill('squat');
	await settled();
	expect(rest.active).toBe(false);
	hold();
	store.toggleDone(entry('squat'), 0);
	await vi.waitFor(() => expect(saving).toBe(1));
	expect(rest.active).toBe(false);
	release();
	await settled();
	expect(rest).toMatchObject({ active: true, left: 120, workoutId: store.workout?.id });
	// A correction is not a new set.
	rest.add(-60);
	store.updateField(entry('squat'), 'weight', '85');
	store.leaveNumbers(entry('squat'));
	store.addSet('squat');
	await settled();
	expect(rest.left).toBeLessThanOrEqual(60);
	expect(rest.active).toBe(true);
	store.toggleDone(entry('squat'), 0);
	await settled();
	expect(rest).toMatchObject({ active: false, canRestart: false });
});

test('sets saved together start one rest, from the last of them', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	for (const index of [0, 1]) fill('squat', index);
	await settled();
	hold();
	const now = vi.spyOn(Date, 'now');
	const base = 1_800_000_000_000;
	try {
		now.mockReturnValue(base + 50_000);
		store.toggleDone(entry('squat', 1), 1);
		now.mockReturnValue(base);
		store.toggleDone(entry('squat', 0), 0);
		now.mockReturnValue(base + 60_000);
		release();
		await settled();
		expect(rest.left).toBe(110);
	} finally {
		now.mockRestore();
	}
});

test('a set that could not be saved starts no rest', async () => {
	await store.addExercise(exercise('squat'));
	fill('squat');
	await settled();
	failing = () => true;
	store.toggleDone(entry('squat'), 0);
	await settled();
	expect(entry('squat').error).toBe('saveFailed');
	expect(rest).toMatchObject({ active: false, canRestart: false });
});

test('the rest goes with the workout, and stays when its set is removed', async () => {
	for (const end of [() => store.finish(''), () => store.discard()]) {
		await store.addExercise(exercise('squat'));
		store.addSet('squat');
		for (const index of [0, 1]) fill('squat', index);
		store.toggleDone(entry('squat'), 0);
		await settled();
		store.toggleDone(entry('squat', 1), 1);
		await settled();
		store.removeSet('squat', entry('squat', 1).id);
		await settled();
		expect(rest.active).toBe(true);
		store.undo();
		await settled();
		expect(rest.active).toBe(true);
		expect(await end()).toBe(true);
		expect(rest).toMatchObject({ active: false, canRestart: false, workoutId: null });
		await store.start();
	}
});

test('Undo neither starts, ends nor changes a rest', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	for (const index of [0, 1]) {
		fill('squat', index);
		store.toggleDone(entry('squat', index), index);
		await settled();
	}
	rest.add(-60);
	const before = localRest();
	store.removeSet('squat', entry('squat', 0).id);
	await settled();
	store.undo();
	await settled();
	expect(localRest()).toEqual(before);
	rest.skip();
	store.removeExercise('squat');
	await settled();
	store.undo();
	await settled();
	expect(rest).toMatchObject({ active: false, canRestart: true });
	// Marked, but taken away before the phone had it.
	store.addSet('squat');
	fill('squat', 2);
	await settled();
	hold();
	store.toggleDone(entry('squat', 2), 2);
	store.removeSet('squat', entry('squat', 2).id);
	release();
	await settled();
	rest.skip();
	store.undo();
	await settled();
	expect(rest.active).toBe(false);
});

test('Undo still works while its message fades out, and not after', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	await settled();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		const { id } = entry('squat', 1);
		store.removeSet('squat', id);
		vi.advanceTimersByTime(8100);
		expect(store.undoItem).toBeNull();
		expect(store.undo()).toEqual({ focusExerciseId: 'squat', focusSetId: id });
		expect(store.setsByExercise.squat).toHaveLength(2);

		store.removeSet('squat', id);
		vi.advanceTimersByTime(8201);
		expect(store.undo()).toBeNull();
		expect(store.setsByExercise.squat).toHaveLength(1);
	} finally {
		vi.useRealTimers();
	}
	await settled();
	expect((await saved()).sets).toHaveLength(1);
});

test('a set removed while the last message fades out gets its own Undo, for the whole time', async () => {
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	store.addSet('squat');
	await settled();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		const [first, second] = [entry('squat', 1).id, entry('squat', 2).id];
		store.removeSet('squat', first);
		vi.advanceTimersByTime(8100);
		store.removeSet('squat', second);
		vi.advanceTimersByTime(7900);
		expect(store.undoItem).toMatchObject({ set: { id: second } });
		expect(store.undo()).toEqual({ focusExerciseId: 'squat', focusSetId: second });
		expect(store.undo()).toBeNull();
		expect(store.setsByExercise.squat).toHaveLength(2);
	} finally {
		vi.useRealTimers();
	}
	await settled();
});

test('an exercise that could not be added is not brought back by an Undo that is fading out', async () => {
	failing = () => true;
	hold();
	const adding = store.addExercise(exercise('squat'));
	while (!store.setsByExercise.squat) await turn();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		store.removeExercise('squat');
		vi.advanceTimersByTime(8100);
		expect(store.undoItem).toBeNull();
		release();
		expect(await adding).toBe(false);
		expect(store.undo()).toBeNull();
		expect(store.workout?.exerciseIds).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
	failing = () => false;
	await settled();
});

test('typed numbers that could not be saved are not a mark that failed', async () => {
	await store.addExercise(exercise('squat'));
	failing = () => true;
	fill('squat');
	await settled();
	expect(entry('squat')).toMatchObject({ error: 'saveFailed', markFailed: false });
	store.toggleDone(entry('squat'), 0);
	await settled();
	expect(entry('squat')).toMatchObject({ error: 'saveFailed', markFailed: true });
	failing = () => false;
	store.toggleDone(entry('squat'), 0);
	await settled();
	expect(entry('squat')).toMatchObject({ error: null, markFailed: false });
});

test('a rest left by another workout is forgotten when this one is read', async () => {
	vi.resetModules();
	const { rest: fresh } = await import('./rest.svelte.ts');
	const again = (await import('./store.svelte.ts')).workoutStore;
	fresh.start('another', 'set', Date.now());
	await again.load();
	expect(again.status).toBe('open');
	expect(fresh).toMatchObject({ active: false, canRestart: false, workoutId: null });
	fresh.start(again.workout?.id ?? '', 'set', Date.now());
	const { workoutStore: same } = await import('./store.svelte.ts');
	await same.load();
	expect(fresh.active).toBe(true);
});

test('the current set follows the one done last, wherever it is', async () => {
	expect(store.current).toBeNull();
	for (const id of ['squat', 'bench', 'row']) {
		await store.addExercise(exercise(id));
		store.addSet(id);
		for (const index of [0, 1]) fill(id, index);
	}
	await settled();
	const at = () => store.current && [store.current.exerciseId, store.current.index];
	let clock = Date.now();
	const now = vi.spyOn(Date, 'now').mockImplementation(() => ++clock);
	const mark = async (id: string, index: number) => {
		store.toggleDone(entry(id, index), index);
		await settled();
	};
	try {
		expect(at()).toEqual(['squat', 0]);
		expect(store.current).toMatchObject({ count: 2, entry: { id: entry('squat').id } });
		await mark('squat', 0);
		expect(at()).toEqual(['squat', 1]);
		// Another exercise first, because the rack was taken.
		await mark('bench', 0);
		expect(at()).toEqual(['bench', 1]);
		await mark('bench', 1);
		expect(at()).toEqual(['row', 0]);
		await mark('row', 1);
		expect(at()).toEqual(['row', 0]);
		await mark('row', 0);
		expect(at()).toEqual(['squat', 1]);
		await mark('squat', 1);
		expect(store.current).toBeNull();
		await mark('bench', 1);
		expect(at()).toEqual(['bench', 1]);
	} finally {
		now.mockRestore();
	}
});

// Any order of actions, some while a write is held or failing. The seed is in the test's name.
test.each(Array.from({ length: 40 }, (_, seed) => seed))(
	'whatever happens, the phone ends with what the screen shows (%i)',
	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #62
	async (seed) => {
		let state = seed + 1;
		const random = (below: number) => {
			state = (state * 48271) % 2147483647;
			return state % below;
		};
		const kinds = { squat: 'weight', bench: 'time', row: 'reps', curl: 'weight' } as const;
		const ids = Object.keys(kinds) as (keyof typeof kinds)[];
		const pick = () => {
			const id = ids[random(ids.length)] ?? 'squat';
			return { ...exercise(id), kind: kinds[id] };
		};
		const texts = ['', '0', '00', '1', '8', '45', '80', '82,5', 'x'];
		const fields = {
			weight: ['weight', 'reps'],
			reps: ['reps'],
			time: ['minutes', 'seconds'],
		} as const;
		const adding: Promise<boolean>[] = [];
		await store.addExercise(exercise('squat'));
		let bad = false;
		failing = () => bad;
		const actions: (() => void)[] = [];
		for (let step = 0; step < 60; step++) {
			const present = store.workout?.exerciseIds ?? [];
			const id = present[random(present.length || 1)];
			const sets = id ? (store.setsByExercise[id] ?? []) : [];
			const index = random(sets.length || 1);
			const set = sets[index];
			actions.length = 0;
			actions.push(
				() => adding.push(store.addExercise(pick())),
				() => id && store.addSet(id),
				...[0, 1, 2].map(() => () => {
					if (!set) return;
					const before = numbers(set);
					const names = fields[set.kind];
					const name = names[random(names.length)] ?? names[0];
					store.updateField(set, name, texts[random(texts.length)] ?? '');
					if (set.confirmedDoneAt !== null) expect(numbers(set)).toEqual(before);
				}),
				...[0, 1].map(() => () => {
					if (!set) return;
					const after = afterLeaving(set);
					store.leaveNumbers(set);
					if (set.confirmedDoneAt === null) return;
					expect(numbers(set)).toEqual(after);
					expect(written(set)).toEqual(after);
				}),
				() => set && store.toggleDone(set, index),
				() => set && store.toggleDone(set, index),
				() => id && set && store.removeSet(id, set.id),
				() => id && random(3) === 0 && store.removeExercise(id),
				() => id && store.moveExercise(id, random(2) === 0 ? 1 : -1),
				() => store.undo(),
				() => {
					bad = random(2) === 0;
				},
				() => (held !== undefined ? release() : hold()),
			);
			actions[random(actions.length)]?.();
			if (random(3) === 0) await turn();
			if (random(8) === 0) {
				if (held !== undefined) release();
				await settled();
				const rows = new Map((await saved()).sets.map((row) => [row.id, row]));
				for (const shownSet of shown().sets) {
					// Marked done on the screen means it is on the phone.
					if (shownSet.doneAt !== null) {
						expect(rows.get(shownSet.id)?.doneAt).toEqual(expect.any(Number));
					}
				}
			}
		}
		if (held !== undefined) release();
		await Promise.all(adding);
		await settled();
		bad = false;
		// The next change that works takes everything that failed with it.
		expect(await store.addExercise(exercise('last'))).toBe(true);
		await settled();
		expect(await kept()).toEqual(shown());

		fill('last');
		store.toggleDone(entry('last'), 0);
		await settled();
		for (const id of store.workout?.exerciseIds ?? []) {
			for (const set of store.setsByExercise[id] ?? []) store.leaveNumbers(set);
		}
		await settled();
		const done = shown().sets.filter((set) => set.doneAt !== null);
		expect(await store.finish('')).toBe(true);
		await settled();
		expect(await real.openWorkout()).toBeUndefined();
		const { workouts, sets } = await saved();
		expect(workouts).toHaveLength(1);
		const plain = (set: { id: string; weight: unknown; reps: unknown; seconds: unknown }) => [
			set.id,
			set.weight,
			set.reps,
			set.seconds,
		];
		expect(sets.map(plain).sort()).toEqual(done.map(plain).sort());
	},
);

/** A finished workout with one set of squats. Returns how to correct its weight. */
async function past(weight: number) {
	const workout = { id: 'past', name: '', startedAt: 1, finishedAt: 9, exerciseIds: ['squat'] };
	const set = {
		...{ id: 'past-set', workoutId: 'past', exerciseId: 'squat', order: 0, doneAt: 5 },
		...{ kind: 'weight' as const, weight, reps: 5, seconds: null },
	};
	await real.save({ workouts: [workout], sets: [set] });
	return (next: number) => real.save({ sets: [{ ...set, weight: next }] });
}

test('coming back to the workout shows a correction made in the history', async () => {
	const correct = await past(100);
	await store.addExercise(exercise('squat'));
	store.addSet('squat');
	store.updateField(entry('squat', 1), 'reps', '9');
	expect(store.lastSetFor('squat', 0)?.weight).toBe(100);
	await settled();
	await correct(60);
	await store.load();
	await vi.waitFor(() => expect(store.lastSetFor('squat', 0)?.weight).toBe(60));
	expect(store.fallbackRowFor('squat', 0).weight).toBe(60);
	// What was typed stays, and an empty field takes the corrected number.
	expect(entry('squat', 1).repsText).toBe('9');
	store.toggleDone(entry('squat', 1), 1);
	await settled();
	expect(entry('squat', 1)).toMatchObject({ weight: 60, reps: 9 });
	expect(await kept()).toEqual(shown());
});

test('the numbers of last time survive a failed read, and an answer that comes too late', async () => {
	await past(100);
	await store.addExercise(exercise('squat'));
	await settled();
	const working = phone.database as Database;
	phone.database = { ...working, lastSets: async () => Promise.reject(new Error('No')) };
	await store.load();
	await settled();
	expect(store.lastSetFor('squat', 0)?.weight).toBe(100);
	expect(store.status).toBe('open');

	let answer: () => void = () => {};
	const waiting = new Promise<void>((resolve) => {
		answer = resolve;
	});
	phone.database = {
		...working,
		lastSets: async (id: string) => {
			await waiting;
			return working.lastSets(id);
		},
	};
	await store.load();
	await settled();
	phone.database = working;
	expect(await store.discard()).toBe(true);
	await store.start();
	answer();
	await settled();
	// The new workout has no exercises, so it has no last time either.
	expect(store.lastSetFor('squat', 0)).toBeUndefined();
	expect(store.workout?.exerciseIds).toEqual([]);
});
