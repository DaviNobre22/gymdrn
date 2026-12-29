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

const MAX_STAMP_OFFSET = 60_000;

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

async function nameHash(name: string): Promise<string> {
	const bytes = new TextEncoder().encode(name);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	let hex = '';
	for (let i = 0; i < 16; i++) {
		hex += (digest[i] ?? 0).toString(16).padStart(2, '0');
	}
	return hex;
}

async function hashNames(names: Iterable<string>): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	await Promise.all(
		[...new Set(names)].map(async (name) => {
			result.set(name, await nameHash(name));
		}),
	);
	return result;
}

function contentHash(text: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
	}
	return hash >>> 0;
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

	const kindByName = new Map<string, Kind>(file.exercises.map((e) => [e.name, e.kind]));
	const hashByName = await hashNames(file.exercises.map((e) => e.name));
	const nameByShortHash = new Map<string, string>();
	for (const [name, hash] of hashByName) {
		nameByShortHash.set(hash.slice(0, 16), name);
	}

	return db.transact(['workouts', 'sets', 'customExercises'], 'readonly', undefined, async (tx) => {
		const workoutsStore = tx.objectStore('workouts');
		const rows = (await Promise.all(
			file.workouts.map((workout) => track(workoutsStore.get(workout.id))),
		)) as (Workout | undefined)[];

		let newWorkouts = 0;
		let newSets = 0;
		const setCounts = new Map<string, number>();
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
				setCounts.set(set.name, (setCounts.get(set.name) ?? 0) + 1);
			}
		}

		const exercises: HevyExercise[] = [...setCounts.entries()]
			.map(([name, sets]) => ({
				name,
				kind: kindByName.get(name) ?? 'weight',
				sets,
			}))
			.sort((a, b) => b.sets - a.sets || byCodeUnit(a.name, b.name));

		const matches = new Map<string, string>();
		if (existing.length > 0 && nameByShortHash.size > 0) {
			existing.sort((a, b) => b.startedAt - a.startedAt || byCodeUnit(b.file.id, a.file.id));
			const byWorkout = tx.objectStore('sets').index('byWorkout');
			const setGroups = (await Promise.all(
				existing.map(({ file: workout }) => track(byWorkout.getAll(workout.id))),
			)) as WorkoutSet[][];

			const wanted = nameByShortHash.size;
			for (let i = 0; i < existing.length && matches.size < wanted; i++) {
				const workout = existing[i]?.file;
				const sets = setGroups[i];
				if (!workout || !sets?.length) continue;

				const prefix = `${workout.id}-`;
				for (const set of sets) {
					if (!set.id.startsWith(prefix)) continue;
					const rest = set.id.slice(prefix.length);
					const dash = rest.indexOf('-');
					const name = dash === -1 ? undefined : nameByShortHash.get(rest.slice(0, dash));
					if (name && !matches.has(name)) {
						matches.set(name, set.exerciseId);
					}
				}
			}

			if (matches.size > 0) {
				const ids = [...new Set(matches.values())];
				const customStore = tx.objectStore('customExercises');
				const customRows = (await Promise.all(ids.map((id) => track(customStore.get(id))))) as (
					| CustomExercise
					| undefined
				)[];
				const deletedIds = new Set<string>();
				for (let i = 0; i < ids.length; i++) {
					const id = ids[i];
					const row = customRows[i];
					if (id && row && row.deletedAt !== null) deletedIds.add(id);
				}
				for (const [name, id] of matches) {
					if (deletedIds.has(id) && id !== `hevy-${hashByName.get(name)}`) {
						matches.delete(name);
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
	const allNames: string[] = [];
	for (const workout of file.workouts) {
		for (const set of workout.sets) allNames.push(set.name);
	}
	const hashByName = await hashNames(allNames);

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

			const usedNames = new Set<string>();
			for (const workout of newWorkouts) {
				for (const set of workout.sets) usedNames.add(set.name);
			}

			const toCheck = new Set<string>();
			for (const name of usedNames) {
				const matched = matches.get(name);
				if (matched) toCheck.add(matched);
				toCheck.add(`hevy-${hashByName.get(name)}`);
			}

			const customStore = tx.objectStore('customExercises');
			const checkIds = [...toCheck];
			const checkRows = (await Promise.all(checkIds.map((id) => track(customStore.get(id))))) as (
				| CustomExercise
				| undefined
			)[];
			const customById = new Map<string, CustomExercise>();
			for (let i = 0; i < checkIds.length; i++) {
				const id = checkIds[i];
				const row = checkRows[i];
				if (id && row) customById.set(id, row);
			}

			const neededOwn = new Map<string, string>();
			const resolved = new Map<string, string>();
			for (const name of usedNames) {
				const ownId = `hevy-${hashByName.get(name)}`;
				const matched = matches.get(name);
				const matchedRow = matched ? customById.get(matched) : undefined;
				const usable =
					matched && (matched === ownId || !matchedRow || matchedRow.deletedAt === null);
				if (usable) {
					resolved.set(name, matched);
					if (matched === ownId) neededOwn.set(ownId, name);
				} else {
					resolved.set(name, ownId);
					neededOwn.set(ownId, name);
				}
			}

			const now = Date.now();
			const writes: Promise<unknown>[] = [];
			const outboxStore = tx.objectStore('outbox');

			for (const [id, name] of neededOwn) {
				const prev = customById.get(id);
				if (prev && prev.deletedAt === null) continue;
				// New own exercises start at 1 so later edits or deletions on another phone always win.
				const row: CustomExercise = prev
					? { ...prev, deletedAt: null, updatedAt: Math.max(now, prev.updatedAt + 1) }
					: {
							id,
							name,
							kind: kindByName.get(name) ?? 'weight',
							equipment: parseEquipment(name),
							primaryMuscles: [],
							secondaryMuscles: [],
							notes: '',
							updatedAt: 1,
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
				const seenBySetKey = new Map<string, number>();
				const span = workout.finishedAt - workout.startedAt;
				const count = workout.sets.length;
				const hashParts = [workout.name];
				const pendingSets: Omit<WorkoutSet, 'updatedAt'>[] = [];

				for (let i = 0; i < count; i++) {
					const set = workout.sets[i];
					if (!set) continue;
					const hash = hashByName.get(set.name) ?? '';
					const shortHash = hash.slice(0, 16);
					const exerciseId = resolved.get(set.name) ?? `hevy-${hash}`;
					if (!seenExercises.has(exerciseId)) {
						seenExercises.add(exerciseId);
						exerciseIds.push(exerciseId);
					}
					const order = orderByExercise.get(exerciseId) ?? 0;
					orderByExercise.set(exerciseId, order + 1);
					const doneAt = workout.startedAt + Math.floor((span * (i + 1)) / count);
					const values = `${set.weight ?? 0}x${set.reps ?? 0}x${set.seconds ?? 0}`;
					const setKey = `${shortHash}-${values}`;
					const n = seenBySetKey.get(setKey) ?? 0;
					seenBySetKey.set(setKey, n + 1);
					hashParts.push(
						exerciseId,
						set.kind,
						String(set.weight ?? ''),
						String(set.reps ?? ''),
						String(set.seconds ?? ''),
					);
					// Build the id from the set's values so two phones importing different exports never collide on a row number.
					pendingSets.push({
						id: `${workout.id}-${setKey}-${n}`,
						workoutId: workout.id,
						exerciseId,
						order,
						kind: set.kind,
						weight: set.weight,
						reps: set.reps,
						seconds: set.seconds,
						doneAt,
						deletedAt: null,
					});
				}

				// Stamp from the workout's time and content so an import never undoes later edits or mixes two phones' matches.
				const updatedAt =
					workout.finishedAt + (contentHash(hashParts.join('\0')) % MAX_STAMP_OFFSET) + 1;

				for (const pending of pendingSets) {
					writes.push(track(setsStore.put({ ...pending, updatedAt })));
					setCount++;
				}

				const row: Workout = {
					id: workout.id,
					name: workout.name,
					namedAt: updatedAt,
					startedAt: workout.startedAt,
					finishedAt: workout.finishedAt,
					exerciseIds,
					updatedAt,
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
