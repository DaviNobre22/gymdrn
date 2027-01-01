import type { IDBPTransaction } from 'idb';
import { newId } from '../db/database';
import type { CustomExercise, Database, Kind, Store, Workout, WorkoutSet } from '../db/types';
import type { HevyFile, HevyWorkout } from './hevy';
import type { FoundExercise } from './review';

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

const ownIdOf = (hash: string | undefined) => `hevy-${hash}`;

/** What is in the file and not on the phone. */
function countNew(file: HevyFile, savedIds: ReadonlySet<string>) {
	const workouts = file.workouts.filter(({ id }) => !savedIds.has(id));
	let sets = 0;
	let from: number | null = null;
	let to: number | null = null;
	const setCounts = new Map<string, number>();
	for (const workout of workouts) {
		sets += workout.sets.length;
		from = Math.min(from ?? workout.startedAt, workout.startedAt);
		to = Math.max(to ?? workout.startedAt, workout.startedAt);
		for (const { name } of workout.sets) setCounts.set(name, (setCounts.get(name) ?? 0) + 1);
	}
	return { workouts: workouts.length, sets, from, to, setCounts };
}

type Tx<M extends IDBTransactionMode> = IDBPTransaction<unknown, Store[], M>;

const isDeleted = (row: CustomExercise | undefined) => row !== undefined && row.deletedAt !== null;

/** Own exercises by id, removed ones included. */
async function readCustom(
	tx: Tx<'readonly'> | Tx<'readwrite'>,
	ids: Iterable<string>,
): Promise<Map<string, CustomExercise>> {
	const store = tx.objectStore('customExercises');
	const rows = (await Promise.all([...ids].map((id) => track(store.get(id))))) as (
		| CustomExercise
		| undefined
	)[];
	return new Map(rows.flatMap((row) => (row ? [[row.id, row]] : [])));
}

/** Hevy name to the exercise it was last saved as. The set's id holds the start of the name's hash. */
async function readMatches(
	tx: Tx<'readonly'>,
	saved: readonly Workout[],
	nameByShortHash: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
	const matches = new Map<string, string>();
	const byWorkout = tx.objectStore('sets').index('byWorkout');
	const newestFirst = [...saved].sort(
		(a, b) => b.startedAt - a.startedAt || byCodeUnit(b.id, a.id),
	);
	for (const { id } of newestFirst) {
		if (matches.size >= nameByShortHash.size) break;
		const prefix = `${id}-`;
		for (const set of (await byWorkout.getAll(id)) as WorkoutSet[]) {
			if (!set.id.startsWith(prefix)) continue;
			const [hash = '', ...rest] = set.id.slice(prefix.length).split('-');
			const name = rest.length > 0 ? nameByShortHash.get(hash) : undefined;
			if (name && !matches.has(name)) matches.set(name, set.exerciseId);
		}
	}
	return matches;
}

/** Looks only: what an import would add, the exercises in it, and how they were matched before. */
export async function checkImport(
	db: Database,
	file: HevyFile,
): Promise<{
	workouts: number;
	sets: number;
	from: number | null;
	to: number | null;
	exercises: FoundExercise[];
	matches: Map<string, string>;
}> {
	if (file.workouts.length === 0) {
		return { workouts: 0, sets: 0, from: null, to: null, exercises: [], matches: new Map() };
	}

	const kindByName = new Map<string, Kind>(file.exercises.map((e) => [e.name, e.kind]));
	const hashByName = await hashNames(file.exercises.map((e) => e.name));
	const nameByShortHash = new Map<string, string>();
	for (const [name, hash] of hashByName) {
		nameByShortHash.set(hash.slice(0, 16), name);
	}

	return db.transact(['workouts', 'sets', 'customExercises'], 'readonly', undefined, async (tx) => {
		const saved = (await tx
			.objectStore('workouts')
			.getAll(IDBKeyRange.bound('hevy-', 'hevy.', false, true))) as Workout[];
		const { setCounts, ...added } = countNew(file, new Set(saved.map(({ id }) => id)));
		const exercises: FoundExercise[] = [...setCounts]
			.map(([name, sets]) => ({
				name,
				kind: kindByName.get(name) ?? 'weight',
				sets,
				ownId: ownIdOf(hashByName.get(name)),
			}))
			.sort((a, b) => b.sets - a.sets || byCodeUnit(a.name, b.name));

		const matches = await readMatches(tx, saved, nameByShortHash);
		const custom = await readCustom(tx, new Set(matches.values()));
		for (const [name, id] of matches) {
			// Its own exercise comes back with the import, so that one is still a match.
			if (isDeleted(custom.get(id)) && id !== ownIdOf(hashByName.get(name))) matches.delete(name);
		}
		return { ...added, exercises, matches };
	});
}

/** The exercise each Hevy name becomes, and which of those are own exercises that must exist. */
async function chooseExercises(
	tx: Tx<'readwrite'>,
	names: ReadonlySet<string>,
	matches: ReadonlyMap<string, string>,
	hashByName: ReadonlyMap<string, string>,
) {
	const ownIds = new Map([...names].map((name) => [name, ownIdOf(hashByName.get(name))]));
	const matched = [...names].flatMap((name) => matches.get(name) || []);
	const custom = await readCustom(tx, new Set([...matched, ...ownIds.values()]));

	const exerciseOf = new Map<string, string>();
	const own = new Map<string, { name: string; previous: CustomExercise | undefined }>();
	for (const [name, ownId] of ownIds) {
		const match = matches.get(name);
		// It may have been deleted since it was chosen.
		const usable = match && !isDeleted(custom.get(match));
		const id = usable ? match : ownId;
		exerciseOf.set(name, id);
		if (id === ownId) own.set(ownId, { name, previous: custom.get(ownId) });
	}
	return { exerciseOf, own };
}

/** The own exercise to write for `name`, or nothing if it is there already. */
function ownExercise(
	id: string,
	name: string,
	kind: Kind,
	previous: CustomExercise | undefined,
): CustomExercise | undefined {
	if (previous?.deletedAt === null) return undefined;
	// New own exercises start at 1 so later edits or deletions on another phone win;
	// bringing a deleted one back steps just past its deletion so later edits still win.
	if (previous) return { ...previous, deletedAt: null, updatedAt: previous.updatedAt + 1 };
	return {
		id,
		name,
		kind,
		equipment: parseEquipment(name),
		primaryMuscles: [],
		secondaryMuscles: [],
		notes: '',
		updatedAt: 1,
		deletedAt: null,
	};
}

/** The rows of one workout. `exerciseOf` is Hevy name to exercise id. */
function toRows(
	workout: HevyWorkout,
	exerciseOf: ReadonlyMap<string, string>,
	hashByName: ReadonlyMap<string, string>,
): { row: Workout; sets: WorkoutSet[] } {
	const orderByExercise = new Map<string, number>();
	const seenBySetKey = new Map<string, number>();
	const span = workout.finishedAt - workout.startedAt;
	const count = workout.sets.length;
	const hashParts = [workout.name, String(workout.startedAt), String(workout.finishedAt)];

	const pending = workout.sets.map(({ name, kind, weight, reps, seconds }, i) => {
		const hash = hashByName.get(name) ?? '';
		const exerciseId = exerciseOf.get(name) ?? ownIdOf(hash);
		const order = orderByExercise.get(exerciseId) ?? 0;
		orderByExercise.set(exerciseId, order + 1);
		const setKey = `${hash.slice(0, 16)}-${weight ?? 0}x${reps ?? 0}x${seconds ?? 0}`;
		const n = seenBySetKey.get(setKey) ?? 0;
		seenBySetKey.set(setKey, n + 1);
		hashParts.push(exerciseId, kind, ...[weight, reps, seconds].map((value) => `${value ?? ''}`));
		return {
			// Build the id from the set's values so two phones importing different exports never collide on a row number.
			id: `${workout.id}-${setKey}-${n}`,
			workoutId: workout.id,
			exerciseId,
			order,
			kind,
			weight,
			reps,
			seconds,
			doneAt: workout.startedAt + Math.floor((span * (i + 1)) / count),
			deletedAt: null,
		};
	});

	// Stamp in the first minute of 1970 from the workout's content and times so an import never
	// undoes later edits or mixes two phones' matches or time zones.
	const updatedAt = (contentHash(hashParts.join('\0')) % MAX_STAMP_OFFSET) + 1;
	return {
		row: {
			id: workout.id,
			name: workout.name,
			namedAt: updatedAt,
			startedAt: workout.startedAt,
			finishedAt: workout.finishedAt,
			exerciseIds: [...orderByExercise.keys()],
			updatedAt,
			deletedAt: null,
		},
		sets: pending.map((set) => ({ ...set, updatedAt })),
	};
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

			const writes: Promise<unknown>[] = [];
			const put = (table: Store, row: object) => {
				writes.push(track(tx.objectStore(table).put(row)));
			};
			const send = (kind: 'workouts' | 'customExercises', id: string) =>
				put('outbox', { kind, id, change: newId() });

			const names = new Set(newWorkouts.flatMap(({ sets }) => sets.map(({ name }) => name)));
			const { exerciseOf, own } = await chooseExercises(tx, names, matches, hashByName);
			for (const [id, { name, previous }] of own) {
				const row = ownExercise(id, name, kindByName.get(name) ?? 'weight', previous);
				if (!row) continue;
				put('customExercises', row);
				send('customExercises', id);
			}

			let setCount = 0;
			for (const workout of newWorkouts) {
				const { row, sets } = toRows(workout, exerciseOf, hashByName);
				for (const set of sets) put('sets', set);
				put('workouts', row);
				send('workouts', workout.id);
				setCount += sets.length;
			}

			await Promise.all(writes);
			await done;
			return { workouts: newWorkouts.length, sets: setCount };
		},
	);

	if (result.workouts > 0) db.onSaved?.();
	return result;
}
