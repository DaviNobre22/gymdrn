import type { Kind, WorkoutSet } from '../src/lib/db/types';
import listData from '../src/lib/exercises/data/list.json';
import { createSearch } from '../src/lib/exercises/search';
import {
	EQUIPMENT,
	type Equipment,
	type Exercise,
	MUSCLES,
	type Muscle,
} from '../src/lib/exercises/types';
import { progressOf } from '../src/lib/history/progress';
import type { SharedRoutine, SharedWorkout } from '../src/lib/sync/protocol';
import { isPlainObject } from './accounts';

const MAX_SEARCH_RESULTS = 25;
const MAX_QUERY_LENGTH = 200;
const DEFAULT_WORKOUT_LIMIT = 5;
const MAX_WORKOUT_LIMIT = 10;
const MAX_RECENT_WORKOUTS = 20;

const LIBRARY: Exercise[] = (listData as Omit<Exercise, 'custom'>[]).map((exercise) => ({
	...exercise,
	custom: false,
}));
const LIBRARY_BY_ID = new Map<string, Exercise>(LIBRARY.map((exercise) => [exercise.id, exercise]));
const searchLibrary = createSearch(LIBRARY, 'en');
const MUSCLE_SET = new Set<string>(MUSCLES);
const EQUIPMENT_SET = new Set<string>(EQUIPMENT);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface ToolDefinition {
	name: string;
	title: string;
	description: string;
	inputSchema: {
		type: 'object';
		properties: Record<string, unknown>;
		required?: string[];
		additionalProperties: false;
	};
	annotations:
		| { readOnlyHint: true }
		| {
				readOnlyHint: false;
				destructiveHint: boolean;
				idempotentHint: boolean;
				openWorldHint: boolean;
		  };
}

export interface ToolResult {
	content: [{ type: 'text'; text: string }];
	isError?: true;
}

export const TOOLS: readonly ToolDefinition[] = [
	{
		name: 'search_exercises',
		title: 'Search exercises',
		description:
			'Search the exercise library (English and Portuguese) and the user’s custom exercises. Filter by primary muscle or equipment. Returns up to 25 matches, with custom exercises first.',
		inputSchema: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					maxLength: MAX_QUERY_LENGTH,
					description: 'Text to match against English or Portuguese exercise names.',
				},
				muscle: {
					type: 'string',
					enum: [...MUSCLES],
					description: 'Primary muscle worked.',
				},
				equipment: {
					type: 'string',
					enum: [...EQUIPMENT],
					description: 'Equipment required.',
				},
			},
			additionalProperties: false,
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: 'list_routines',
		title: 'List routines',
		description:
			'List the user’s saved workout routines with exercise and set counts, in the order shown in the app.',
		inputSchema: {
			type: 'object',
			properties: {},
			additionalProperties: false,
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: 'get_routine',
		title: 'Get routine',
		description:
			'Get a saved workout routine with its exercises and sets. Weights are in kg and durations in seconds. A weight of null means "same as last time".',
		inputSchema: {
			type: 'object',
			properties: {
				id: {
					type: 'string',
					minLength: 1,
					description: 'Routine ID from list_routines.',
				},
			},
			required: ['id'],
			additionalProperties: false,
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: 'list_workouts',
		title: 'List workouts',
		description:
			'List finished workouts, newest first, with only completed live sets. Weights are in kg and durations in seconds. Returns 5 workouts by default (1 to 10). Pass nextCursor as cursor for the next page.',
		inputSchema: {
			type: 'object',
			properties: {
				limit: {
					type: 'integer',
					minimum: 1,
					maximum: MAX_WORKOUT_LIMIT,
					description: 'Number of workouts to return (1 to 10, default 5).',
				},
				cursor: {
					type: 'string',
					minLength: 1,
					description: 'Pagination cursor returned as nextCursor by a previous call.',
				},
			},
			additionalProperties: false,
		},
		annotations: { readOnlyHint: true },
	},
	{
		name: 'exercise_progress',
		title: 'Exercise progress',
		description:
			'Get personal records and recent best-set history for one exercise. Weights are in kg, durations in seconds, and timestamps are ISO 8601 UTC. Returns up to 20 most recent workouts, newest first, plus the total workout count.',
		inputSchema: {
			type: 'object',
			properties: {
				exerciseId: {
					type: 'string',
					minLength: 1,
					description: 'Exercise ID from search_exercises, a routine, or a workout.',
				},
			},
			required: ['exerciseId'],
			additionalProperties: false,
		},
		annotations: { readOnlyHint: true },
	},
];

const SEARCH_KEYS = new Set(['query', 'muscle', 'equipment']);
const NO_KEYS = new Set<string>();
const ROUTINE_KEYS = new Set(['id']);
const WORKOUT_KEYS = new Set(['limit', 'cursor']);
const PROGRESS_KEYS = new Set(['exerciseId']);

export function toolOk(data: unknown): ToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

export function toolError(message: string): ToolResult {
	return { isError: true, content: [{ type: 'text', text: message }] };
}

export function findUnexpectedKey(
	args: Record<string, unknown>,
	allowed: Set<string>,
): string | null {
	for (const key of Object.keys(args)) {
		if (!allowed.has(key)) return key;
	}
	return null;
}

function iso(ms: number): string {
	return new Date(ms).toISOString();
}

type FormattedSet =
	| { weight: number | null; reps: number | null }
	| { reps: number | null }
	| { seconds: number | null };

function formatSet(set: {
	kind: Kind;
	weight: number | null;
	reps: number | null;
	seconds: number | null;
}): FormattedSet {
	if (set.kind === 'weight') return { weight: set.weight, reps: set.reps };
	if (set.kind === 'reps') return { reps: set.reps };
	return { seconds: set.seconds };
}

interface CustomExerciseRow {
	id: string;
	name: string;
	kind: Kind;
	equipment: string | null;
	primary_muscles: string;
	secondary_muscles: string;
}

function customToExercise(row: CustomExerciseRow): Exercise {
	const primaryMuscles = JSON.parse(row.primary_muscles) as string[];
	const secondaryMuscles = JSON.parse(row.secondary_muscles) as string[];
	return {
		id: row.id,
		en: row.name,
		pt: row.name,
		kind: row.kind,
		equipment:
			row.equipment !== null && EQUIPMENT_SET.has(row.equipment)
				? (row.equipment as Equipment)
				: null,
		primary: primaryMuscles.filter((muscle): muscle is Muscle => MUSCLE_SET.has(muscle)),
		secondary: secondaryMuscles.filter((muscle): muscle is Muscle => MUSCLE_SET.has(muscle)),
		custom: true,
	};
}

interface ExerciseInfo {
	en: string | null;
	pt: string | null;
	kind: Kind | null;
}

export type RowCounter = (rows: number) => void;

async function runAll<T>(statement: D1PreparedStatement, count: RowCounter): Promise<T[]> {
	const result = await statement.all<T>();
	count(result.meta?.rows_read ?? 0);
	return result.results;
}

async function resolveExercises(
	db: D1Database,
	userId: string,
	exerciseIds: Iterable<string>,
	count: RowCounter,
): Promise<Map<string, ExerciseInfo>> {
	const resolved = new Map<string, ExerciseInfo>();
	const missing: string[] = [];
	const seenMissing = new Set<string>();

	for (const id of exerciseIds) {
		if (resolved.has(id)) continue;
		const lib = LIBRARY_BY_ID.get(id);
		if (lib) {
			resolved.set(id, { en: lib.en, pt: lib.pt, kind: lib.kind });
		} else if (!seenMissing.has(id)) {
			seenMissing.add(id);
			missing.push(id);
		}
	}

	if (missing.length > 0) {
		const results = await runAll<{ id: string; name: string; kind: Kind }>(
			db
				.prepare(
					`SELECT id, json_extract(data, '$.data.name') AS name, json_extract(data, '$.data.kind') AS kind
					 FROM records
					 WHERE user_id = ? AND kind = 'customExercises'
					   AND id IN (SELECT value FROM json_each(?))`,
				)
				.bind(userId, JSON.stringify(missing)),
			count,
		);
		for (const row of results) {
			resolved.set(row.id, { en: row.name, pt: row.name, kind: row.kind });
		}
	}

	return resolved;
}

export function libraryKind(id: string): Kind | undefined {
	return LIBRARY_BY_ID.get(id)?.kind;
}

/** Up to 5 exercises that share the most words with `text`, for an agent that guessed an ID. */
export function closestExercises(text: string): Exercise[] {
	const words = text
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length > 2)
		.slice(0, 10)
		.map((word) => word.replace(/s$/, ''));
	const scored = LIBRARY.map((exercise) => {
		const name = `${exercise.en} ${exercise.pt}`.toLowerCase();
		return { exercise, name, score: words.filter((word) => name.includes(word)).length };
	});
	return scored
		.filter(({ score }) => score > 0)
		.sort((a, b) => b.score - a.score || a.name.length - b.name.length)
		.slice(0, 5)
		.map(({ exercise }) => exercise);
}

function encodeCursor(finishedAt: number, id: string): string {
	const bytes = encoder.encode(JSON.stringify([finishedAt, id]));
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function decodeCursor(raw: string): { finishedAt: number; id: string } | null {
	if (raw.length === 0 || raw.length > 1_000 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
	try {
		const padded = raw
			.replaceAll('-', '+')
			.replaceAll('_', '/')
			.padEnd(Math.ceil(raw.length / 4) * 4, '=');
		const binary = atob(padded);
		const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
		const parsed: unknown = JSON.parse(decoder.decode(bytes));
		if (!Array.isArray(parsed) || parsed.length !== 2) return null;
		const [finishedAt, id] = parsed;
		if (
			typeof finishedAt !== 'number' ||
			!Number.isInteger(finishedAt) ||
			finishedAt < 0 ||
			typeof id !== 'string' ||
			id.length === 0
		) {
			return null;
		}
		if (encodeCursor(finishedAt, id) !== raw) return null;
		return { finishedAt, id };
	} catch {
		return null;
	}
}

/** The argument if it is one of the allowed words, null if it is missing, or the refusal. */
function readChoice<T extends string>(
	args: Record<string, unknown>,
	key: string,
	allowed: readonly T[],
): T | null | ToolResult {
	const value = Object.hasOwn(args, key) ? args[key] : undefined;
	if (value === undefined) return null;
	return (
		allowed.find((one) => one === value) ??
		toolError(`"${key}" must be one of: ${allowed.join(', ')}.`)
	);
}

async function searchExercises(
	db: D1Database,
	userId: string,
	args: Record<string, unknown>,
	count: RowCounter,
): Promise<ToolResult> {
	const extra = findUnexpectedKey(args, SEARCH_KEYS);
	if (extra !== null) {
		return toolError(`Unknown argument "${extra}". Allowed arguments: query, muscle, equipment.`);
	}

	let query = '';
	if (Object.hasOwn(args, 'query') && args.query !== undefined) {
		if (typeof args.query !== 'string' || args.query.length > MAX_QUERY_LENGTH) {
			return toolError(`"query" must be a string of at most ${MAX_QUERY_LENGTH} characters.`);
		}
		query = args.query;
	}

	const muscle = readChoice(args, 'muscle', MUSCLES);
	if (typeof muscle === 'object' && muscle !== null) return muscle;
	const equipment = readChoice(args, 'equipment', EQUIPMENT);
	if (typeof equipment === 'object' && equipment !== null) return equipment;

	const results = await runAll<CustomExerciseRow>(
		db
			.prepare(
				`SELECT
					id,
					json_extract(data, '$.data.name') AS name,
					json_extract(data, '$.data.kind') AS kind,
					json_extract(data, '$.data.equipment') AS equipment,
					json_extract(data, '$.data.primaryMuscles') AS primary_muscles,
					json_extract(data, '$.data.secondaryMuscles') AS secondary_muscles
				 FROM records
				 WHERE user_id = ? AND kind = 'customExercises'
				   AND json_extract(data, '$.data.deleted') = 0`,
			)
			.bind(userId),
		count,
	);

	const filters = { query, muscles: muscle && [muscle], equipment };
	const customExercises = results.map(customToExercise);
	const customMatches =
		customExercises.length > 0 ? createSearch(customExercises, 'en')(filters) : [];
	const libraryMatches = searchLibrary(filters);

	const total = customMatches.length + libraryMatches.length;
	const exercises = customMatches
		.slice(0, MAX_SEARCH_RESULTS)
		.concat(libraryMatches.slice(0, Math.max(0, MAX_SEARCH_RESULTS - customMatches.length)));

	return toolOk({ total, exercises });
}

async function listRoutines(
	db: D1Database,
	userId: string,
	args: Record<string, unknown>,
	count: RowCounter,
): Promise<ToolResult> {
	const extra = findUnexpectedKey(args, NO_KEYS);
	if (extra !== null) {
		return toolError(`Unknown argument "${extra}". list_routines takes no arguments.`);
	}

	const results = await runAll<{
		id: string;
		name: string;
		exercises: number;
		sets: number;
		updated_at: number;
	}>(
		db
			.prepare(
				`SELECT
					id,
					json_extract(data, '$.data.name') AS name,
					json_array_length(data, '$.data.exercises') AS exercises,
					(
						SELECT COALESCE(SUM(json_array_length(value, '$.sets')), 0)
						FROM json_each(records.data, '$.data.exercises')
					) AS sets,
					json_extract(data, '$.data.updatedAt') AS updated_at
				 FROM records
				 WHERE user_id = ? AND kind = 'routines'
				   AND json_extract(data, '$.data.deleted') = 0
				 ORDER BY json_extract(data, '$.data.order') ASC, id ASC`,
			)
			.bind(userId),
		count,
	);

	return toolOk({
		routines: results.map((row) => ({
			id: row.id,
			name: row.name,
			exercises: row.exercises,
			sets: row.sets,
			updatedAt: iso(row.updated_at),
		})),
	});
}

async function getRoutine(
	db: D1Database,
	userId: string,
	args: Record<string, unknown>,
	count: RowCounter,
): Promise<ToolResult> {
	const extra = findUnexpectedKey(args, ROUTINE_KEYS);
	if (extra !== null) {
		return toolError(`Unknown argument "${extra}". Allowed arguments: id.`);
	}

	const id = Object.hasOwn(args, 'id') ? args.id : undefined;
	if (typeof id !== 'string' || id.length === 0) {
		return toolError('"id" must be a non-empty string. Call list_routines to see valid IDs.');
	}

	const [row] = await runAll<{ data: string }>(
		db
			.prepare(
				`SELECT data FROM records
				 WHERE user_id = ? AND kind = 'routines' AND id = ?
				   AND json_extract(data, '$.data.deleted') = 0`,
			)
			.bind(userId, id),
		count,
	);
	if (!row) {
		return toolError('Routine not found. Call list_routines to see valid routine IDs.');
	}

	const routine = (JSON.parse(row.data) as { data: SharedRoutine }).data;
	return toolOk(await describeRoutine(db, userId, routine, count));
}

/** A routine as agents see it. */
export async function describeRoutine(
	db: D1Database,
	userId: string,
	routine: SharedRoutine,
	count: RowCounter,
) {
	const names = await resolveExercises(
		db,
		userId,
		routine.exercises.map((exercise) => exercise.exerciseId),
		count,
	);

	return {
		id: routine.id,
		name: routine.name,
		updatedAt: iso(routine.updatedAt),
		exercises: routine.exercises.map((exercise) => {
			const info = names.get(exercise.exerciseId);
			return {
				exerciseId: exercise.exerciseId,
				en: info?.en ?? null,
				pt: info?.pt ?? null,
				sets: exercise.sets.map(formatSet),
			};
		}),
	};
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
async function listWorkouts(
	db: D1Database,
	userId: string,
	args: Record<string, unknown>,
	count: RowCounter,
): Promise<ToolResult> {
	const extra = findUnexpectedKey(args, WORKOUT_KEYS);
	if (extra !== null) {
		return toolError(`Unknown argument "${extra}". Allowed arguments: limit, cursor.`);
	}

	let limit = DEFAULT_WORKOUT_LIMIT;
	if (Object.hasOwn(args, 'limit') && args.limit !== undefined) {
		if (
			typeof args.limit !== 'number' ||
			!Number.isInteger(args.limit) ||
			args.limit < 1 ||
			args.limit > MAX_WORKOUT_LIMIT
		) {
			return toolError(`"limit" must be an integer between 1 and ${MAX_WORKOUT_LIMIT}.`);
		}
		limit = args.limit;
	}

	let cursor: { finishedAt: number; id: string } | null = null;
	if (Object.hasOwn(args, 'cursor') && args.cursor !== undefined) {
		if (typeof args.cursor !== 'string') {
			return toolError('"cursor" must be the exact nextCursor string from list_workouts.');
		}
		cursor = decodeCursor(args.cursor);
		if (!cursor) {
			return toolError(
				'Invalid cursor. Use the exact nextCursor value returned by a previous list_workouts call.',
			);
		}
	}

	const statement = cursor
		? db
				.prepare(
					`SELECT id, data FROM records
					 WHERE user_id = ? AND kind = 'workouts'
					   AND json_extract(data, '$.data.deleted') = 0
					   AND (
					     json_extract(data, '$.data.finishedAt') < ?
					     OR (json_extract(data, '$.data.finishedAt') = ? AND id > ?)
					   )
					 ORDER BY json_extract(data, '$.data.finishedAt') DESC, id ASC
					 LIMIT ?`,
				)
				.bind(userId, cursor.finishedAt, cursor.finishedAt, cursor.id, limit + 1)
		: db
				.prepare(
					`SELECT id, data FROM records
					 WHERE user_id = ? AND kind = 'workouts'
					   AND json_extract(data, '$.data.deleted') = 0
					 ORDER BY json_extract(data, '$.data.finishedAt') DESC, id ASC
					 LIMIT ?`,
				)
				.bind(userId, limit + 1);

	const results = await runAll<{ id: string; data: string }>(statement, count);
	const hasMore = results.length > limit;
	const pageRows = hasMore ? results.slice(0, limit) : results;
	const parsed = pageRows.map((row) => (JSON.parse(row.data) as { data: SharedWorkout }).data);

	const exerciseIds = new Set<string>();
	for (const workout of parsed) {
		for (const set of workout.sets) {
			if (!set.deleted && set.doneAt !== null) exerciseIds.add(set.exerciseId);
		}
	}
	const names = await resolveExercises(db, userId, exerciseIds, count);

	const workouts = parsed.map((workout) => {
		const byExercise = new Map<string, SharedWorkout['sets']>();
		for (const set of workout.sets) {
			if (set.deleted || set.doneAt === null) continue;
			const list = byExercise.get(set.exerciseId) ?? [];
			list.push(set);
			byExercise.set(set.exerciseId, list);
		}

		const exercises = [];
		for (const exerciseId of [...workout.exerciseIds, ...byExercise.keys()]) {
			const sets = byExercise.get(exerciseId);
			if (!sets || sets.length === 0) continue;
			byExercise.delete(exerciseId);
			sets.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
			const info = names.get(exerciseId);
			exercises.push({
				exerciseId,
				en: info?.en ?? null,
				pt: info?.pt ?? null,
				sets: sets.map(formatSet),
			});
		}

		return {
			id: workout.id,
			name: workout.name,
			startedAt: iso(workout.startedAt),
			finishedAt: iso(workout.finishedAt),
			exercises,
		};
	});

	const last = parsed.at(-1);
	return toolOk(
		hasMore && last
			? { workouts, nextCursor: encodeCursor(last.finishedAt, last.id) }
			: { workouts },
	);
}

interface ProgressSetRow {
	workout_id: string;
	id: string;
	kind: Kind;
	weight: number | null;
	reps: number | null;
	seconds: number | null;
	done_at: number;
}

async function exerciseProgress(
	db: D1Database,
	userId: string,
	args: Record<string, unknown>,
	count: RowCounter,
): Promise<ToolResult> {
	const extra = findUnexpectedKey(args, PROGRESS_KEYS);
	if (extra !== null) {
		return toolError(`Unknown argument "${extra}". Allowed arguments: exerciseId.`);
	}

	const exerciseId = Object.hasOwn(args, 'exerciseId') ? args.exerciseId : undefined;
	if (typeof exerciseId !== 'string' || exerciseId.length === 0) {
		return toolError(
			'"exerciseId" must be a non-empty string. Call search_exercises to find valid IDs.',
		);
	}

	const [names, results] = await Promise.all([
		resolveExercises(db, userId, [exerciseId], count),
		runAll<ProgressSetRow>(
			db
				.prepare(
					`SELECT
						r.id AS workout_id,
						json_extract(s.value, '$.id') AS id,
						json_extract(s.value, '$.kind') AS kind,
						json_extract(s.value, '$.weight') AS weight,
						json_extract(s.value, '$.reps') AS reps,
						json_extract(s.value, '$.seconds') AS seconds,
						json_extract(s.value, '$.doneAt') AS done_at
					 FROM records r
					 JOIN json_each(r.data, '$.data.sets') s
					 WHERE r.user_id = ? AND r.kind = 'workouts'
					   AND instr(r.data, ?) > 0
					   AND json_extract(r.data, '$.data.deleted') = 0
					   AND json_extract(s.value, '$.exerciseId') = ?
					   AND json_extract(s.value, '$.deleted') = 0
					   AND json_extract(s.value, '$.doneAt') IS NOT NULL`,
				)
				.bind(userId, `"exerciseId":${JSON.stringify(exerciseId)}`, exerciseId),
			count,
		),
	]);

	const info = names.get(exerciseId);
	if (!info && results.length === 0) {
		return toolError('Exercise not found. Call search_exercises to find valid exercise IDs.');
	}

	const sets: WorkoutSet[] = results.map((row) => ({
		id: row.id,
		workoutId: row.workout_id,
		exerciseId,
		order: 0,
		kind: row.kind,
		weight: row.weight,
		reps: row.reps,
		seconds: row.seconds,
		doneAt: row.done_at,
		updatedAt: 0,
		deletedAt: null,
	}));

	const baseKind: Kind = info?.kind ?? sets[0]?.kind ?? 'weight';
	const progress = progressOf(sets, baseKind);
	if (!progress) {
		return toolOk({
			exerciseId,
			en: info?.en ?? null,
			pt: info?.pt ?? null,
			kind: baseKind,
			records: [],
			workouts: 0,
			recent: [],
		});
	}

	return toolOk({
		exerciseId,
		en: info?.en ?? null,
		pt: info?.pt ?? null,
		kind: progress.kind,
		records: progress.records.map((record) => ({
			name: record.name,
			value: record.value,
			at: iso(record.set.doneAt ?? 0),
			set: formatSet(record.set),
		})),
		workouts: progress.points.length,
		recent: progress.points
			.slice(-MAX_RECENT_WORKOUTS)
			.reverse()
			.map((point) => ({
				workoutId: point.workoutId,
				at: iso(point.at),
				set: formatSet(point.set),
			})),
	});
}

export type ToolRunner = (
	db: D1Database,
	userId: string,
	args: Record<string, unknown>,
	count: RowCounter,
) => Promise<ToolResult>;

const TOOL_RUNNERS: Record<string, ToolRunner> = {
	search_exercises: searchExercises,
	list_routines: listRoutines,
	get_routine: getRoutine,
	list_workouts: listWorkouts,
	exercise_progress: exerciseProgress,
};

export function findTool(name: string): ToolRunner | null {
	return Object.hasOwn(TOOL_RUNNERS, name) ? (TOOL_RUNNERS[name] ?? null) : null;
}

/** Runs one read-only tool for `userId` and returns what it read. */
export async function runTool(
	runner: ToolRunner,
	db: D1Database,
	userId: string,
	rawArgs: unknown,
): Promise<{ result: ToolResult; rowsRead: number }> {
	const args = rawArgs === undefined ? {} : rawArgs;
	let rowsRead = 0;
	const count: RowCounter = (rows) => {
		rowsRead += rows;
	};
	const result = isPlainObject(args)
		? await runner(db, userId, args, count)
		: toolError('Arguments must be a JSON object.');
	return { result, rowsRead };
}
