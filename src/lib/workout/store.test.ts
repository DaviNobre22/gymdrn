import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import { type Database, OPEN, type Workout } from '#lib/db/types.ts';
import type { Exercise } from '#lib/exercises/types.ts';

const phone = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => phone.database }));

type Store = typeof import('./store.svelte.ts')['workoutStore'];

let store: Store;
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
			.map(({ id, exerciseId, order, weight, reps, doneAt }) => ({
				id,
				exerciseId,
				order,
				weight,
				reps,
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

// Any order of actions, some while a write is held or failing. The seed is in the test's name.
test.each(Array.from({ length: 40 }, (_, seed) => seed))(
	'whatever happens, the phone ends with what the screen shows (%i)',
	async (seed) => {
		let state = seed + 1;
		const random = (below: number) => {
			state = (state * 48271) % 2147483647;
			return state % below;
		};
		const ids = ['squat', 'bench', 'row', 'curl'];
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
				() => adding.push(store.addExercise(exercise(ids[random(ids.length)] ?? 'squat'))),
				() => id && store.addSet(id),
				() => set && store.updateField(set, 'weight', String(random(200))),
				() => set && store.updateField(set, 'reps', String(random(20))),
				() => set && store.toggleDone(set, index),
				() => set && store.toggleDone(set, index),
				() => id && set && store.removeSet(id, set.id),
				() => id && random(3) === 0 && store.removeExercise(id),
				() => id && store.moveExercise(id, random(2) === 0 ? 1 : -1),
				() => store.undo(),
				() => {
					bad = random(2) === 0;
				},
				() => (held ? release() : hold()),
			);
			actions[random(actions.length)]?.();
			if (random(3) === 0) await turn();
			if (random(8) === 0) {
				if (held) release();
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
		if (held) release();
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
		const done = shown().sets.filter((set) => set.doneAt !== null);
		expect(await store.finish('')).toBe(true);
		await settled();
		expect(await real.openWorkout()).toBeUndefined();
		const { workouts, sets } = await saved();
		expect(workouts).toHaveLength(1);
		expect(sets.map((set) => set.id).sort()).toEqual(done.map((set) => set.id).sort());
	},
);
