import type { Kind, RoutineExercise } from '../src/lib/db/types';
import { changeByAgent, routineByAgent } from '../src/lib/sync/agent-change';
import type { SharedRoutine } from '../src/lib/sync/protocol';
import { isPlainObject } from './accounts';
import { type Change, changeRecord, Refusal, type WritingAgent } from './agent-save';
import {
	closestExercises,
	describeRoutine,
	findUnexpectedKey,
	libraryKind,
	type RowCounter,
	type ToolDefinition,
	type ToolResult,
	toolError,
	toolOk,
} from './agent-tools';

const MAX_NAME_LENGTH = 100;
const MAX_EXERCISES = 100;
const MAX_SETS = 50;
/** As in the app. */
const TOO_MUCH = 10_000;

type Field = 'weight' | 'reps' | 'seconds';
type RoutineSet = RoutineExercise['sets'][number];
type AskedSet = Record<Field, number | null> & { sent: Field[] };
interface AskedExercise {
	exerciseId: string;
	sets: AskedSet[];
}

const FIELDS: Record<Kind, readonly Field[]> = {
	weight: ['weight', 'reps'],
	reps: ['reps'],
	time: ['seconds'],
};

const KINDS: readonly Kind[] = ['weight', 'reps', 'time'];

const LIMITS: Record<Field, { valid: (value: number) => boolean; text: string }> = {
	weight: {
		valid: (value) => value >= 0 && value < TOO_MUCH,
		text: `a number of kg from 0 to under ${TOO_MUCH}, or null for "same as last time"`,
	},
	reps: {
		valid: (value) => Number.isInteger(value) && value >= 1 && value < TOO_MUCH,
		text: `a whole number from 1 to under ${TOO_MUCH}, or null`,
	},
	seconds: {
		valid: (value) => Number.isInteger(value) && value >= 1 && value < TOO_MUCH * 60,
		text: 'a whole number of seconds from 1, or null',
	},
};

const SETS_HELP =
	'Leave weight out (or null) unless the user asks for a weight: null means "same as last time", and the app fills in what they lifted last. A number replaces that.';

const NAME_SCHEMA = {
	type: 'string',
	minLength: 1,
	maxLength: MAX_NAME_LENGTH,
	description: 'Name shown in the app, in the user’s language.',
};

const EXERCISES_SCHEMA = {
	type: 'array',
	minItems: 1,
	maxItems: MAX_EXERCISES,
	description: 'Every exercise of the routine, in order. Each exercise only once.',
	items: {
		type: 'object',
		properties: {
			exerciseId: { type: 'string', minLength: 1, description: 'ID from search_exercises.' },
			sets: {
				type: 'array',
				minItems: 1,
				maxItems: MAX_SETS,
				description: `One entry per set. Exercises with weight take weight and reps, bodyweight ones take reps, timed ones take seconds. ${SETS_HELP}`,
				items: {
					type: 'object',
					properties: {
						weight: {
							type: ['number', 'null'],
							minimum: 0,
							exclusiveMaximum: TOO_MUCH,
							description:
								'In kg, rounded to 2 decimals. Null or left out means "same as last time".',
						},
						reps: { type: ['integer', 'null'], minimum: 1, exclusiveMaximum: TOO_MUCH },
						seconds: { type: ['integer', 'null'], minimum: 1, exclusiveMaximum: TOO_MUCH * 60 },
					},
					additionalProperties: false,
				},
			},
		},
		required: ['exerciseId', 'sets'],
		additionalProperties: false,
	},
};

export const ROUTINE_TOOLS: readonly ToolDefinition[] = [
	{
		name: 'create_routine',
		title: 'Create routine',
		description: `Create a workout routine, last in the user’s list. It is saved at once, and the user can undo it in the app. Find exercise IDs with search_exercises first. ${SETS_HELP} A routine with the same name, exercises and sets is not made twice.`,
		inputSchema: {
			type: 'object',
			properties: { name: NAME_SCHEMA, exercises: EXERCISES_SCHEMA },
			required: ['name', 'exercises'],
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		name: 'update_routine',
		title: 'Change routine',
		description: `Change the name, or the exercises and sets, of a saved routine. It is saved at once, and the user can undo it in the app. Call get_routine first and pass its updatedAt as basedOn: if the routine changed since, nothing is saved and you read it again. "exercises" replaces the whole list, so send every exercise and set that should stay, and keep their null weights null. ${SETS_HELP}`,
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'string', minLength: 1, description: 'Routine ID from list_routines.' },
				basedOn: {
					type: 'string',
					minLength: 1,
					description: 'The updatedAt that get_routine gave for the version you are changing.',
				},
				name: { ...NAME_SCHEMA, description: 'New name. Leave out to keep it.' },
				exercises: {
					...EXERCISES_SCHEMA,
					description: `${EXERCISES_SCHEMA.description} Leave out to keep them.`,
				},
			},
			required: ['id', 'basedOn'],
			additionalProperties: false,
		},
		annotations: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
];

function checkKeys(value: Record<string, unknown>, allowed: readonly string[], where = ''): void {
	const extra = findUnexpectedKey(value, new Set(allowed));
	if (extra === null) return;
	throw new Refusal(`Unknown argument "${extra}"${where}. Allowed: ${allowed.join(', ')}.`);
}

function readName(value: unknown): string {
	const name = typeof value === 'string' ? value.trim() : '';
	if (name && name.length <= MAX_NAME_LENGTH) return name;
	throw new Refusal(`"name" must be a text of 1 to ${MAX_NAME_LENGTH} characters.`);
}

function readSet(value: unknown, where: string): AskedSet {
	if (!isPlainObject(value)) throw new Refusal(`${where} must be an object.`);
	checkKeys(value, ['weight', 'reps', 'seconds'], ` in ${where}`);
	const read = (field: Field): number | null => {
		const sent = value[field] ?? null;
		if (sent === null) return null;
		// The app takes 2 decimals, and a set with more could not be marked done.
		const number = field === 'weight' ? Math.round(Number(sent) * 100) / 100 : sent;
		if (typeof sent === 'number' && typeof number === 'number' && LIMITS[field].valid(number)) {
			return number;
		}
		throw new Refusal(`"${field}" in ${where} must be ${LIMITS[field].text}.`);
	};
	return {
		weight: read('weight'),
		reps: read('reps'),
		seconds: read('seconds'),
		sent: Object.keys(value) as Field[],
	};
}

function readExercise(value: unknown, index: number): AskedExercise {
	const where = `exercises[${index}]`;
	if (!isPlainObject(value)) throw new Refusal(`${where} must be an object.`);
	checkKeys(value, ['exerciseId', 'sets'], ` in ${where}`);
	const { exerciseId, sets } = value;
	if (typeof exerciseId !== 'string' || exerciseId.length === 0) {
		throw new Refusal(`"exerciseId" in ${where} must be an ID from search_exercises.`);
	}
	if (!Array.isArray(sets) || sets.length === 0 || sets.length > MAX_SETS) {
		throw new Refusal(`"sets" in ${where} must be a list of 1 to ${MAX_SETS} sets.`);
	}
	return { exerciseId, sets: sets.map((set, i) => readSet(set, `${where}.sets[${i}]`)) };
}

function readExercises(value: unknown): AskedExercise[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > MAX_EXERCISES) {
		throw new Refusal(`"exercises" must be a list of 1 to ${MAX_EXERCISES} exercises.`);
	}
	const exercises = value.map(readExercise);
	const seen = new Set<string>();
	for (const { exerciseId } of exercises) {
		if (seen.has(exerciseId)) {
			throw new Refusal(`"${exerciseId}" is there twice. Put all its sets in one entry.`);
		}
		seen.add(exerciseId);
	}
	return exercises;
}

/** As it was sent, so that what was read goes back in unchanged; otherwise the first that can hold it. */
function toSet({ sent, ...numbers }: AskedSet, kinds: Kind[], exerciseId: string): RoutineSet {
	const same = (kind: Kind) =>
		FIELDS[kind].length === sent.length && FIELDS[kind].every((field) => sent.includes(field));
	const fits = (kind: Kind) =>
		sent.every((field) => numbers[field] === null || FIELDS[kind].includes(field));
	const kind = kinds.find(same) ?? kinds.find(fits);
	if (kind) return { kind, ...numbers };
	const allowed = [...new Set(kinds.flatMap((one) => FIELDS[one]))].join(' and ');
	throw new Refusal(`The sets of "${exerciseId}" only take ${allowed}.`);
}

interface CustomRow {
	id: string;
	kind: Kind;
}

/** The exercises as the app keeps them. One the routine has already may stay, even if it was deleted. */
function toExercises(
	asked: AskedExercise[],
	customs: CustomRow[],
	old: RoutineExercise[] = [],
): RoutineExercise[] {
	return asked.map(({ exerciseId, sets }) => {
		const now = libraryKind(exerciseId) ?? customs.find(({ id }) => id === exerciseId)?.kind;
		const had = old.find((exercise) => exercise.exerciseId === exerciseId)?.sets ?? [];
		// In an order that saving doesn't change, or the same request again would mean something else.
		const before = KINDS.filter((kind) => had.some((set) => set.kind === kind));
		const kinds = now ? [now, ...before] : before;
		if (kinds.length === 0) throw new Refusal(unknownExercise(exerciseId));
		return { exerciseId, sets: sets.map((set) => toSet(set, kinds, exerciseId)) };
	});
}

function unknownExercise(exerciseId: string): string {
	const near = closestExercises(exerciseId).map(({ id, en }) => `${en} (${id})`);
	return [
		`Nothing was saved: there is no exercise with the ID "${exerciseId.slice(0, 100)}".`,
		...(near.length > 0 ? [`Did you mean: ${near.join(', ')}?`] : []),
		'Call search_exercises to find the exact ID, also of the user’s custom exercises.',
	].join(' ');
}

function sameExercises(a: RoutineExercise[], b: RoutineExercise[]): boolean {
	const text = (exercises: RoutineExercise[]) =>
		JSON.stringify(
			exercises.map(({ exerciseId, sets }) => [
				exerciseId,
				sets.map(({ kind, weight, reps, seconds }) => [kind, weight, reps, seconds]),
			]),
		);
	return text(a) === text(b);
}

const parseRoutine = (data: string) => (JSON.parse(data) as { data: SharedRoutine }).data;

function customsStatement(db: D1Database, userId: string, asked: AskedExercise[]) {
	const ids = asked.map(({ exerciseId }) => exerciseId).filter((id) => !libraryKind(id));
	return db
		.prepare(
			`SELECT id, json_extract(data, '$.data.kind') AS kind
			 FROM records
			 WHERE user_id = ? AND kind = 'customExercises'
			   AND id IN (SELECT value FROM json_each(?))
			   AND json_extract(data, '$.data.deleted') = 0`,
		)
		.bind(userId, JSON.stringify(ids));
}

type WriteTool = (
	db: D1Database,
	agent: WritingAgent,
	args: Record<string, unknown>,
	count: RowCounter,
) => Promise<SharedRoutine>;

const createRoutine: WriteTool = (db, agent, args, count) => {
	checkKeys(args, ['name', 'exercises']);
	const name = readName(args.name);
	const asked = readExercises(args.exercises);
	const id = crypto.randomUUID();

	const routines = db
		.prepare(
			`SELECT
				json_extract(data, '$.data.order') AS place,
				CASE WHEN json_extract(data, '$.data.name') = ? THEN data END AS data
			 FROM records
			 WHERE user_id = ? AND kind = 'routines'
			   AND json_extract(data, '$.data.deleted') = 0`,
		)
		.bind(name, agent.userId);

	const decide = ([rows = [], customs = []]: unknown[][]): Change<SharedRoutine> => {
		const exercises = toExercises(asked, customs as CustomRow[]);
		const saved = rows as { place: number; data: string | null }[];
		const same = saved
			.flatMap(({ data }) => (data === null ? [] : [parseRoutine(data)]))
			.find((routine) => sameExercises(routine.exercises, exercises));
		if (same) return { answer: same };
		const order = saved.reduce((highest, { place }) => Math.max(highest, place), -1) + 1;
		const edit = { agent: agent.name, name, exercises };
		const made = routineByAgent({ id, order }, edit, Date.now());
		return { answer: made, save: { kind: 'routines', data: made } };
	};
	return changeRecord(
		db,
		agent,
		[routines, customsStatement(db, agent.userId, asked)],
		decide,
		count,
	);
};

const updateRoutine: WriteTool = (db, agent, args, count) => {
	checkKeys(args, ['id', 'basedOn', 'name', 'exercises']);
	const { id, basedOn } = args;
	if (typeof id !== 'string' || id.length === 0) {
		throw new Refusal('"id" must be a routine ID from list_routines.');
	}
	const version = typeof basedOn === 'string' ? Date.parse(basedOn) : Number.NaN;
	if (Number.isNaN(version)) {
		throw new Refusal('"basedOn" must be the updatedAt that get_routine gave for this routine.');
	}
	const newName = args.name === undefined ? null : readName(args.name);
	const asked = args.exercises === undefined ? null : readExercises(args.exercises);
	if (newName === null && asked === null) {
		throw new Refusal('Nothing to change: pass "name", "exercises" or both.');
	}

	const routine = db
		.prepare(
			`SELECT data FROM records
			 WHERE user_id = ? AND kind = 'routines' AND id = ?
			   AND json_extract(data, '$.data.deleted') = 0`,
		)
		.bind(agent.userId, id);

	const decide = ([rows = [], customs = []]: unknown[][]): Change<SharedRoutine> => {
		const [row] = rows as { data: string }[];
		if (!row) {
			throw new Refusal('Routine not found. Call list_routines to see valid routine IDs.');
		}
		const before = parseRoutine(row.data);
		const name = newName ?? before.name;
		const exercises = asked
			? toExercises(asked, customs as CustomRow[], before.exercises)
			: before.exercises;
		// The same request again, or nothing to do: what is asked for is what there is.
		if (name === before.name && sameExercises(exercises, before.exercises)) {
			return { answer: before };
		}
		if (before.updatedAt !== version) {
			throw new Refusal(
				'Nothing was saved: the routine changed since the version in "basedOn". Call get_routine, look at what is there now, and make your change on top of it.',
			);
		}
		const edit = { agent: agent.name, name, exercises };
		const changed = changeByAgent(before, edit, Date.now());
		return { answer: changed, save: { kind: 'routines', data: changed } };
	};
	return changeRecord(
		db,
		agent,
		[routine, customsStatement(db, agent.userId, asked ?? [])],
		decide,
		count,
	);
};

const WRITE_TOOLS = new Map<string, WriteTool>([
	['create_routine', createRoutine],
	['update_routine', updateRoutine],
]);

export function findWriteTool(name: string): WriteTool | null {
	return WRITE_TOOLS.get(name) ?? null;
}

const READ_ONLY_MESSAGE =
	'Nothing was saved: the user approved this connection for reading only. To let it create and change routines, they disconnect it in gymdrn (Settings → AI agents), then connect it again and approve.';

/** Runs a tool that writes, for an agent that may. */
export async function runWriteTool(
	tool: WriteTool,
	db: D1Database,
	agent: WritingAgent & { canWrite: boolean },
	rawArgs: unknown,
): Promise<{ result: ToolResult; rowsRead: number }> {
	if (!agent.canWrite) return { result: toolError(READ_ONLY_MESSAGE), rowsRead: 0 };
	let rowsRead = 0;
	const count: RowCounter = (rows) => {
		rowsRead += rows;
	};
	const args = rawArgs ?? {};
	try {
		if (!isPlainObject(args)) throw new Refusal('Arguments must be a JSON object.');
		const routine = await tool(db, agent, args, count);
		const result = toolOk(await describeRoutine(db, agent.userId, routine, count));
		return { result, rowsRead };
	} catch (err) {
		if (err instanceof Refusal) return { result: toolError(err.message), rowsRead };
		throw err;
	}
}
