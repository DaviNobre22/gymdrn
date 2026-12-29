import { newId } from '../db/database';
import type { CustomExercise, Database, Kind, Workout, WorkoutSet } from '../db/types';
import type { HevyExercise, HevyFile, HevyWorkout } from './hevy';

const BRACKETS_RE = /\(([^()]*)\)\s*$/;

const EQUIPMENT_BY_LABEL: Readonly<Record<string, string>> = {
	barbell: 'barbell',
	dumbbell: 'dumbbell',
	cable: 'cable',
	machine: 'machine',
	'smith machine': 'machine',
	kettlebell: 'kettlebells',
	band: 'bands',
};

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function track<T>(promise: Promise<T>): Promise<T> {
	promise.catch(() => {});
	return promise;
}

function parseEquipment(name: string): string | null {
	const match = BRACKETS_RE.exec(name);
	if (!match) return null;
	const label = (match[1] ?? '').trim().toLowerCase();
	return Object.hasOwn(EQUIPMENT_BY_LABEL, label) ? (EQUIPMENT_BY_LABEL[label] ?? null) : null;
}

async function ownExerciseId(name: string): Promise<string> {
	const bytes = new TextEncoder().encode(name);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	let hex = '';
	for (let i = 0; i < 16; i++) {
		hex += (digest[i] ?? 0).toString(16).padStart(2, '0');
	}
	return `hevy-${hex}`;
}

/** Looks only: what an import would add, the exercises in it, and how they were matched before. */
export async function checkImport(
	db: Database,
	file: HevyFile,
): Promise<{
	workouts: number;
	sets: number;
	exercises: HevyExercise[];
	matches: Map<string, string>;
}> {
	if (file.workouts.length === 0) {
		return { workouts: 0, sets: 0, exercises: [], matches: new Map() };
	}

	return db.transact(['workouts', 'sets'], 'readonly', undefined, async (tx) => {
		const workoutsStore = tx.objectStore('workouts');
		const rows = (await Promise.all(
			file.workouts.map((workout) => track(workoutsStore.get(workout.id))),
		)) as (Workout | undefined)[];

		let newWorkouts = 0;
		let newSets = 0;
		const exerciseStats = new Map<
			string,
			{ name: string; sets: number; hasWeight: boolean; hasReps: boolean }
		>();
		const existing: { file: HevyWorkout; startedAt: number }[] = [];

		for (let i = 0; i < file.workouts.length; i++) {
			const fileWorkout = file.workouts[i];
			if (!fileWorkout) continue;
			const dbWorkout = rows[i];
			if (dbWorkout) {
				existing.push({ file: fileWorkout, startedAt: dbWorkout.startedAt });
				continue;
			}
			newWorkouts++;
			newSets += fileWorkout.sets.length;
			for (const set of fileWorkout.sets) {
				let stats = exerciseStats.get(set.name);
				if (!stats) {
					stats = { name: set.name, sets: 0, hasWeight: false, hasReps: false };
					exerciseStats.set(set.name, stats);
				}
				stats.sets++;
				if (set.kind === 'weight') stats.hasWeight = true;
				else if (set.kind === 'reps') stats.hasReps = true;
			}
		}

		const exercises: HevyExercise[] = [...exerciseStats.values()]
			.map((stats) => ({
				name: stats.name,
				kind: (stats.hasWeight ? 'weight' : stats.hasReps ? 'reps' : 'time') as Kind,
				sets: stats.sets,
			}))
			.sort((a, b) => b.sets - a.sets);

		const matches = new Map<string, string>();
		if (existing.length > 0 && file.exercises.length > 0) {
			existing.sort((a, b) => b.startedAt - a.startedAt || byCodeUnit(b.file.id, a.file.id));
			const byWorkout = tx.objectStore('sets').index('byWorkout');
			const setGroups = (await Promise.all(
				existing.map(({ file: workout }) => track(byWorkout.getAll(workout.id))),
			)) as WorkoutSet[][];

			const wanted = file.exercises.length;
			for (let i = 0; i < existing.length && matches.size < wanted; i++) {
				const workout = existing[i]?.file;
				const sets = setGroups[i];
				if (!workout || !sets?.length) continue;

				const nameById = new Map<string, string>();
				for (const set of workout.sets) {
					nameById.set(`${workout.id}-${set.key}`, set.name);
				}

				for (const set of sets) {
					const name = nameById.get(set.id);
					if (name && !matches.has(name)) {
						matches.set(name, set.exerciseId);
					}
				}
			}
		}

		return { workouts: newWorkouts, sets: newSets, exercises, matches };
	});
}

/** Adds what is missing, all or nothing. `matches` is Hevy name to exercise id; others become own exercises. */
export async function saveImport(
	db: Database,
	file: HevyFile,
	matches: ReadonlyMap<string, string>,
): Promise<{ workouts: number; sets: number }> {
	if (file.workouts.length === 0) return { workouts: 0, sets: 0 };

	const kindByName = new Map<string, Kind>(file.exercises.map((e) => [e.name, e.kind]));
	const namesToHash = new Set<string>();
	for (const workout of file.workouts) {
		for (const set of workout.sets) {
			const matched = matches.get(set.name);
			if (!matched || matched.startsWith('hevy-')) {
				namesToHash.add(set.name);
			}
		}
	}

	const ownIdByName = new Map<string, string>();
	await Promise.all(
		[...namesToHash].map(async (name) => {
			ownIdByName.set(name, await ownExerciseId(name));
		}),
	);

	const result = await db.transact(
		['workouts', 'sets', 'customExercises', 'outbox'],
		'readwrite',
		{ durability: 'strict' },
		async (tx, done) => {
			const workoutsStore = tx.objectStore('workouts');
			const existingKeys = await Promise.all(
				file.workouts.map((workout) => track(workoutsStore.getKey(workout.id))),
			);

			const newWorkouts = file.workouts.filter((_, i) => existingKeys[i] === undefined);
			if (newWorkouts.length === 0) return { workouts: 0, sets: 0 };

			const neededOwn = new Map<string, string>();
			const exerciseIdFor = (name: string): string => {
				const matched = matches.get(name);
				const ownId = ownIdByName.get(name);
				if (!matched) {
					const id = ownId ?? name;
					neededOwn.set(id, name);
					return id;
				}
				if (ownId && matched === ownId) {
					neededOwn.set(ownId, name);
				}
				return matched;
			};

			for (const workout of newWorkouts) {
				for (const set of workout.sets) {
					exerciseIdFor(set.name);
				}
			}

			const customStore = tx.objectStore('customExercises');
			const ownIds = [...neededOwn.keys()];
			const existingOwn = (await Promise.all(ownIds.map((id) => track(customStore.get(id))))) as (
				| CustomExercise
				| undefined
			)[];

			const now = Date.now();
			const writes: Promise<unknown>[] = [];
			const outboxStore = tx.objectStore('outbox');

			for (let i = 0; i < ownIds.length; i++) {
				const id = ownIds[i];
				const prev = existingOwn[i];
				if (!id || (prev && prev.deletedAt === null)) continue;
				const name = neededOwn.get(id) ?? '';
				const updatedAt = prev ? Math.max(now, prev.updatedAt + 1) : now;
				const row: CustomExercise = {
					id,
					name,
					kind: kindByName.get(name) ?? 'weight',
					equipment: parseEquipment(name),
					primaryMuscles: [],
					secondaryMuscles: [],
					notes: '',
					updatedAt,
					deletedAt: null,
				};
				writes.push(track(customStore.put(row)));
				writes.push(track(outboxStore.put({ kind: 'customExercises', id, change: newId() })));
			}

			const setsStore = tx.objectStore('sets');
			let setCount = 0;

			for (const workout of newWorkouts) {
				const exerciseIds: string[] = [];
				const seenExercises = new Set<string>();
				const orderByExercise = new Map<string, number>();
				const span = workout.finishedAt - workout.startedAt;
				const count = workout.sets.length;

				for (let i = 0; i < count; i++) {
					const set = workout.sets[i];
					if (!set) continue;
					const exerciseId = exerciseIdFor(set.name);
					if (!seenExercises.has(exerciseId)) {
						seenExercises.add(exerciseId);
						exerciseIds.push(exerciseId);
					}
					const order = orderByExercise.get(exerciseId) ?? 0;
					orderByExercise.set(exerciseId, order + 1);
					const doneAt = workout.startedAt + Math.floor((span * (i + 1)) / count);
					const row: WorkoutSet = {
						id: `${workout.id}-${set.key}`,
						workoutId: workout.id,
						exerciseId,
						order,
						kind: set.kind,
						weight: set.weight,
						reps: set.reps,
						seconds: set.seconds,
						doneAt,
						updatedAt: now,
						deletedAt: null,
					};
					writes.push(track(setsStore.put(row)));
					setCount++;
				}

				const row: Workout = {
					id: workout.id,
					name: workout.name,
					namedAt: now,
					startedAt: workout.startedAt,
					finishedAt: workout.finishedAt,
					exerciseIds,
					updatedAt: now,
					deletedAt: null,
				};
				writes.push(track(workoutsStore.put(row)));
				writes.push(track(outboxStore.put({ kind: 'workouts', id: workout.id, change: newId() })));
			}

			await Promise.all(writes);
			await done;
			return { workouts: newWorkouts.length, sets: setCount };
		},
	);

	if (result.workouts > 0) db.onSaved?.();
	return result;
}
