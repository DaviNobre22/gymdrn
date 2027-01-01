import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { fiveYears } from '../src/lib/db/five-years';
import type { SyncDocument } from '../src/lib/sync/protocol';
import {
	exerciseDocument,
	routineDocument,
	sharedSet,
	workoutDocument,
} from '../src/lib/sync/test/documents';
import { type Agent, legacy } from './test/agent';
import { type Server, startServer } from './test/server';

const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const CRUNCH = 'Ab_Crunch_Machine';
const PLANK = 'Plank';

let server: Server;
let owner: string;
let ana: { token: string; userId: string };
let bia: { token: string; userId: string };
let agent: Agent;
let other: Agent;

beforeAll(async () => {
	server = await startServer();
	owner = (await server.owner()).token;
}, 30_000);
beforeEach(async () => {
	ana = await server.signIn((await server.invite(owner, 'Ana')).code);
	bia = await server.signIn((await server.invite(owner, 'Bia')).code);
	agent = await server.connectAgent(ana.userId);
	other = await server.connectAgent(bia.userId);
	await server.DB.prepare('DELETE FROM attempts').run();
});
afterEach(() => {
	vi.useRealTimers();
});
afterAll(() => server?.stop());

async function raw(name: string, args: unknown, who = agent) {
	const { body, headers } = legacy('tools/call', { name, arguments: args });
	const response = await server.fetchApi('/mcp', {
		method: 'POST',
		headers: {
			...headers,
			'Content-Type': 'application/json',
			Authorization: `Bearer ${who.token}`,
		},
		body: JSON.stringify(body),
	});
	expect(response.status).toBe(200);
	const { result } = (await response.json()) as {
		result: { isError?: boolean; content: { type: string; text: string }[] };
	};
	expect(result.content).toHaveLength(1);
	return { isError: result.isError === true, text: result.content[0]?.text ?? '' };
}

// biome-ignore lint/suspicious/noExplicitAny: whatever the tool says is what is being checked
async function use(name: string, args: unknown = {}, who = agent): Promise<any> {
	const { isError, text } = await raw(name, args, who);
	expect(isError, text).toBe(false);
	return JSON.parse(text);
}

async function refuses(name: string, args: unknown, who = agent) {
	const { isError, text } = await raw(name, args, who);
	expect(isError, `${name} ${JSON.stringify(args)}`).toBe(true);
	expect(text.length).toBeGreaterThan(10);
}

/** What the database counts for one call. */
async function rowsRead(name: string, args: unknown): Promise<number> {
	const { DB } = server.env;
	let total = 0;
	const counted = (statement: D1PreparedStatement): D1PreparedStatement =>
		new Proxy(statement, {
			get(target, key) {
				if (key === 'bind') return (...values: unknown[]) => counted(target.bind(...values));
				if (key === 'all' || key === 'first') {
					return async () => {
						const result = await target.all();
						total += result.meta.rows_read;
						return key === 'all' ? result : (result.results[0] ?? null);
					};
				}
				const value = Reflect.get(target, key);
				return typeof value === 'function' ? value.bind(target) : value;
			},
		});
	server.env.DB = {
		prepare: (sql: string) => counted(DB.prepare(sql)),
		batch: () => {
			throw new Error('Not counted');
		},
	} as unknown as D1Database;
	try {
		await raw(name, args);
	} finally {
		server.env.DB = DB;
	}
	expect(total).toBeGreaterThan(0);
	return total;
}

async function save(...documents: SyncDocument[]) {
	const { results } = await server.sync(ana.token, documents);
	expect(results.filter(({ refused }) => refused)).toEqual([]);
}

const plannedSets = (count: number) =>
	Array.from({ length: count }, () => ({ kind: 'weight', weight: 60, reps: 8, seconds: null }));

/** Rows counted today for one person's agents, or for `all`. */
async function used(who: string): Promise<number> {
	const row = await server.DB.prepare('SELECT count FROM attempts WHERE key = ?')
		.bind(`agent-rows:${who}`)
		.first<{ count: number }>();
	return row?.count ?? 0;
}

const midnight = (now = Date.now()) => new Date(now).setUTCHours(24, 0, 0, 0);

async function setUsed(who: string, count: number): Promise<void> {
	await server.DB.prepare(
		'INSERT OR REPLACE INTO attempts (key, count, resets_at) VALUES (?, ?, ?)',
	)
		.bind(`agent-rows:${who}`, count, midnight())
		.run();
}

const LIMIT = 'The daily limit for AI agents is used up.';
const PERSON = 1_000_000;
const EVERYBODY = 3_000_000;
const RESERVED = 30_000;

function routine(id: string, more: object = {}): SyncDocument {
	const document = routineDocument(id);
	return { kind: 'routines', data: { ...document.data, ...more } };
}

test('exercises are found in both languages', async () => {
	const english = await use('search_exercises', { query: 'ab crunch machine' });
	expect(english.exercises[0]).toEqual({
		id: CRUNCH,
		en: 'Ab Crunch Machine',
		pt: 'Máquina de Abdominal',
		kind: 'weight',
		equipment: 'machine',
		primary: ['abdominals'],
		secondary: [],
		custom: false,
	});
	const portuguese = await use('search_exercises', { query: 'maquina de abdominal' });
	expect(portuguese.exercises.map(({ id }: { id: string }) => id)).toContain(CRUNCH);
});

test('a search is filtered, counted and cut at 25', async () => {
	const all = await use('search_exercises');
	expect(all.exercises).toHaveLength(25);
	expect(all.total).toBeGreaterThan(800);
	const chest = await use('search_exercises', { muscle: 'chest', equipment: 'dumbbell' });
	expect(chest.total).toBeGreaterThan(0);
	for (const exercise of chest.exercises) {
		expect(exercise.primary).toContain('chest');
		expect(exercise.equipment).toBe('dumbbell');
	}
	expect(await use('search_exercises', { query: 'zzzz' })).toEqual({ total: 0, exercises: [] });
});

test('custom exercises come first, and deleted ones not at all', async () => {
	await save(
		exerciseDocument('mine', { name: 'Bench of my gym' }),
		exerciseDocument('old', { name: 'Bench I removed', deleted: true }),
	);
	const { exercises } = await use('search_exercises', { query: 'bench' });
	expect(exercises[0]).toMatchObject({
		id: 'mine',
		en: 'Bench of my gym',
		pt: 'Bench of my gym',
		custom: true,
	});
	expect(JSON.stringify(exercises)).not.toContain('Bench I removed');
	expect(JSON.stringify(await use('search_exercises', { query: 'bench' }, other))).not.toContain(
		'my gym',
	);
});

test('routines are listed in the order of the app', async () => {
	await save(
		routine('b', { name: 'Second', order: 2 }),
		routine('a', {
			name: 'First',
			order: 1,
			exercises: [
				{ exerciseId: BENCH, sets: plannedSets(2) },
				{ exerciseId: CRUNCH, sets: plannedSets(3) },
			],
		}),
		routine('gone', { name: 'Removed', order: 0, deleted: true }),
	);
	const at = new Date(1000).toISOString();
	expect(await use('list_routines')).toEqual({
		routines: [
			{ id: 'a', name: 'First', exercises: 2, sets: 5, updatedAt: at },
			{ id: 'b', name: 'Second', exercises: 1, sets: 1, updatedAt: at },
		],
	});
	expect(await use('list_routines', {}, other)).toEqual({ routines: [] });
});

test('a routine opens with its names and sets', async () => {
	const set = { weight: null, reps: null, seconds: null };
	await save(
		exerciseDocument('mine', { name: 'My plank', deleted: true }),
		routine('r', {
			exercises: [
				{ exerciseId: CRUNCH, sets: [{ ...set, kind: 'weight', reps: 12 }] },
				{ exerciseId: 'mine', sets: [{ ...set, kind: 'time', seconds: 60 }] },
				{ exerciseId: 'unknown', sets: [{ ...set, kind: 'reps', reps: 10 }] },
			],
		}),
	);
	expect(await use('get_routine', { id: 'r' })).toEqual({
		id: 'r',
		name: 'Push A',
		updatedAt: new Date(1000).toISOString(),
		exercises: [
			{
				exerciseId: CRUNCH,
				en: 'Ab Crunch Machine',
				pt: 'Máquina de Abdominal',
				sets: [{ weight: null, reps: 12 }],
			},
			{ exerciseId: 'mine', en: 'My plank', pt: 'My plank', sets: [{ seconds: 60 }] },
			{ exerciseId: 'unknown', en: null, pt: null, sets: [{ reps: 10 }] },
		],
	});
});

test('a routine that is removed, unknown or of somebody else does not open', async () => {
	await save(routine('r'), routine('gone', { deleted: true }), workoutDocument('w'));
	await refuses('get_routine', { id: 'r' }, other);
	for (const id of ['gone', 'nothing', 'w']) await refuses('get_routine', { id });
});

test('workouts come newest first, with only what was done', async () => {
	await save(
		workoutDocument('old', { finishedAt: 2000 }),
		workoutDocument('new', {
			name: 'Legs',
			startedAt: 5000,
			finishedAt: 9000,
			exerciseIds: [PLANK, CRUNCH, BENCH],
			sets: [
				sharedSet('1', { exerciseId: CRUNCH, order: 1, weight: 50, reps: 9 }),
				sharedSet('2', { exerciseId: CRUNCH, order: 0, weight: 45, reps: 10 }),
				sharedSet('3', { exerciseId: CRUNCH, order: 2, weight: 99, deleted: true }),
				sharedSet('4', { exerciseId: BENCH, weight: 98, doneAt: null }),
				sharedSet('5', {
					exerciseId: PLANK,
					kind: 'time',
					weight: null,
					reps: null,
					seconds: 70,
				}),
			],
		}),
		workoutDocument('gone', { finishedAt: 9999, deleted: true }),
	);
	const { workouts, ...rest } = await use('list_workouts');
	expect(rest).toEqual({});
	expect(workouts.map(({ id }: { id: string }) => id)).toEqual(['new', 'old']);
	expect(workouts[0]).toEqual({
		id: 'new',
		name: 'Legs',
		startedAt: new Date(5000).toISOString(),
		finishedAt: new Date(9000).toISOString(),
		exercises: [
			{ exerciseId: PLANK, en: 'Plank', pt: expect.any(String), sets: [{ seconds: 70 }] },
			{
				exerciseId: CRUNCH,
				en: 'Ab Crunch Machine',
				pt: 'Máquina de Abdominal',
				sets: [
					{ weight: 45, reps: 10 },
					{ weight: 50, reps: 9 },
				],
			},
		],
	});
	expect(await use('list_workouts', {}, other)).toEqual({ workouts: [] });
});

// Two phones: one takes the exercise out while the other corrects its set. The app shows it last.
test('a done set is shown even when its exercise is no longer in the workout', async () => {
	await save(
		workoutDocument('w', {
			exerciseIds: [CRUNCH],
			sets: [
				sharedSet('1', { exerciseId: PLANK, kind: 'time', seconds: 70 }),
				sharedSet('2', { exerciseId: CRUNCH, weight: 55, reps: 8 }),
				sharedSet('3', { exerciseId: BENCH, doneAt: null }),
			],
		}),
	);
	const { workouts } = await use('list_workouts');
	expect(workouts[0].exercises).toMatchObject([
		{ exerciseId: CRUNCH, sets: [{ weight: 55, reps: 8 }] },
		{ exerciseId: PLANK, en: 'Plank', sets: [{ seconds: 70 }] },
	]);
});

test('paging through the workouts gives each one once, in order, even when they finish together', async () => {
	const finished = { a: 1000, b: 4000, c: 3000, d: 3000, e: 3000, f: 3000, g: 2000 };
	const ids = ['b', 'c', 'd', 'e', 'f', 'g', 'a'];
	await save(
		...Object.entries(finished).map(([id, finishedAt]) => workoutDocument(id, { finishedAt })),
	);
	const seen: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await use('list_workouts', cursor ? { limit: 3, cursor } : { limit: 3 });
		expect(page.workouts.length).toBeLessThanOrEqual(3);
		seen.push(...page.workouts.map(({ id }: { id: string }) => id));
		cursor = page.nextCursor;
		expect(seen.length).toBeLessThanOrEqual(ids.length);
	} while (cursor);
	expect(seen).toEqual(ids);
	expect((await use('list_workouts')).workouts).toHaveLength(5);
	expect(await use('list_workouts', { limit: 7 })).not.toHaveProperty('nextCursor');
});

test('a page can be followed whatever the ids look like', async () => {
	const ids = ['a', 'b'].map((end) => '日'.repeat(99) + end);
	await save(...ids.map((id, n) => workoutDocument(id, { sets: [sharedSet(`${n}`)] })));
	const { nextCursor } = await use('list_workouts', { limit: 1 });
	const { workouts } = await use('list_workouts', { limit: 1, cursor: nextCursor });
	expect(workouts[0].id).toBe(ids[1]);
});

test('progress gives the records and the best set of each workout', async () => {
	const lift = (id: string, at: number, weight: number, more: object = {}) =>
		workoutDocument(id, {
			finishedAt: at,
			sets: [
				sharedSet(`${id}-1`, { exerciseId: CRUNCH, weight, reps: 5, doneAt: at }),
				sharedSet(`${id}-2`, { exerciseId: CRUNCH, weight: 10, reps: 5, doneAt: at }),
				sharedSet(`${id}-3`, { exerciseId: CRUNCH, weight: 500, doneAt: null }),
				sharedSet(`${id}-4`, { exerciseId: CRUNCH, weight: 500, deleted: true }),
				sharedSet(`${id}-5`, { exerciseId: BENCH, weight: 500 }),
			],
			...more,
		});
	await save(lift('a', 1000, 60), lift('b', 2000, 50), lift('c', 3000, 400, { deleted: true }));
	await server.sync(bia.token, [lift('d', 4000, 300)]);
	const at = (ms: number) => new Date(ms).toISOString();
	const best = { weight: 60, reps: 5 };
	expect(await use('exercise_progress', { exerciseId: CRUNCH })).toEqual({
		exerciseId: CRUNCH,
		en: 'Ab Crunch Machine',
		pt: 'Máquina de Abdominal',
		kind: 'weight',
		records: [
			{ name: 'weight', value: 60, at: at(1000), set: best },
			{ name: 'oneRepMax', value: 70, at: at(1000), set: best },
		],
		workouts: 2,
		recent: [
			{ workoutId: 'b', at: at(2000), set: { weight: 50, reps: 5 } },
			{ workoutId: 'a', at: at(1000), set: best },
		],
	});
});

test('progress of an exercise never done is empty, and of one nobody knows is refused', async () => {
	expect(await use('exercise_progress', { exerciseId: PLANK })).toMatchObject({
		en: 'Plank',
		kind: 'time',
		records: [],
		workouts: 0,
		recent: [],
	});
	await refuses('exercise_progress', { exerciseId: 'nothing' });
	await server.sync(bia.token, [exerciseDocument('hers')]);
	await refuses('exercise_progress', { exerciseId: 'hers' });
	await save(
		exerciseDocument('mine', { deleted: true }),
		workoutDocument('w', { sets: [sharedSet('1', { exerciseId: 'forgotten' })] }),
	);
	expect(await use('exercise_progress', { exerciseId: 'mine' })).toMatchObject({
		en: 'Sled push',
		workouts: 0,
	});
	expect(await use('exercise_progress', { exerciseId: 'forgotten' })).toMatchObject({
		en: null,
		pt: null,
		workouts: 1,
	});
});

test('wrong arguments are explained, never guessed', async () => {
	const wrong: [string, unknown][] = [
		['search_exercises', { query: 1 }],
		['search_exercises', { muscle: 'peito' }],
		['search_exercises', { equipment: 'constructor' }],
		['search_exercises', { query: 'x'.repeat(201) }],
		['search_exercises', { name: 'bench' }],
		['list_routines', { limit: 1 }],
		['list_routines', []],
		['get_routine', {}],
		['get_routine', { id: 5 }],
		['get_routine', { id: '' }],
		['list_workouts', { limit: 0 }],
		['list_workouts', { limit: 11 }],
		['list_workouts', { limit: 1.5 }],
		['list_workouts', { limit: '5' }],
		['list_workouts', { cursor: 'nonsense' }],
		['list_workouts', { cursor: '' }],
		['exercise_progress', {}],
	];
	for (const [name, args] of wrong) await refuses(name, args);
	// Clients may leave out the arguments of a tool that needs none.
	expect(await use('list_routines', undefined)).toEqual({ routines: [] });
});

test('answers stay small with 5 years of workouts', async () => {
	const documents = [...fiveYears({ end: Date.UTC(2026, 0, 1), seed: 1 })].map(
		({ workout, sets }) =>
			workoutDocument(workout.id, {
				...workout,
				updatedAt: workout.finishedAt,
				sets: sets.map(({ workoutId: _, ...set }) => ({
					...set,
					updatedAt: workout.finishedAt,
					deleted: false,
				})),
			}),
	);
	const last = documents.at(-1)?.data;
	// Many more, and longer, than anybody trains with.
	const sets = Array.from({ length: 6 }, () => ({
		kind: 'weight',
		weight: 102.5,
		reps: 12,
		seconds: null,
	}));
	const exercises = Array.from({ length: 15 }, () => ({ exerciseId: BENCH, sets }));
	await save(...Array.from({ length: 30 }, (_, n) => routine(`routine-${n}`, { exercises })));
	for (let start = 0; start < documents.length; start += 100) {
		const rows = documents
			.slice(start, start + 100)
			.map((document) => [document.data.id, JSON.stringify(document)]);
		await server.DB.prepare(
			`INSERT INTO records (user_id, kind, id, seq, data)
			 SELECT ?, 'workouts', json_extract(value, '$[0]'), ? + key + 1, json_extract(value, '$[1]')
			 FROM json_each(?)`,
		)
			.bind(ana.userId, 30 + start, JSON.stringify(rows))
			.run();
	}
	const page = await raw('list_workouts', { limit: 10 });
	expect(JSON.parse(page.text).workouts[0].id).toBe(last?.id);
	const progress = await raw('exercise_progress', { exerciseId: BENCH });
	const { workouts, recent } = JSON.parse(progress.text);
	expect(workouts).toBeGreaterThan(150);
	expect(recent).toHaveLength(20);
	expect(recent[0].at > recent[19].at).toBe(true);
	const others = [
		await raw('search_exercises', {}),
		await raw('list_routines', {}),
		await raw('get_routine', { id: 'routine-0' }),
	];
	for (const { text } of [page, progress, ...others]) {
		expect(text.length).toBeLessThan(30_000);
	}

	const before = await used(ana.userId);
	const read = await rowsRead('exercise_progress', { exerciseId: BENCH });
	const cost = (await used(ana.userId)) - before;
	expect(cost, 'a call costs what it read').toBeGreaterThan(1000);
	expect(Math.abs(cost - read), 'give or take the counting itself').toBeLessThan(20);

	// The free plan reads 5 million rows a day for everybody, and every set looked at is one.
	expect(await rowsRead('exercise_progress', { exerciseId: BENCH })).toBeLessThan(8_000);
	for (const exerciseId of ['nothing', 'weight', 'Push A', '%']) {
		expect(await rowsRead('exercise_progress', { exerciseId }), exerciseId).toBeLessThan(2_500);
	}
	expect(await rowsRead('list_workouts', { limit: 10 })).toBeLessThan(2_500);
}, 60_000);

test('every call counts, with at least 500 rows, and only calls of tools', async () => {
	const all = await used('all');
	await use('list_routines');
	expect(await used(ana.userId)).toBe(500);
	await use(
		'search_exercises',
		{ query: 'press' },
		await server.connectAgent(ana.userId, 'ChatGPT'),
	);
	expect(await used(ana.userId), 'all agents of a person together').toBe(1000);
	expect(await used('all')).toBe(all + 1000);
	expect(await used(bia.userId)).toBe(0);
	const { body, headers } = legacy('tools/list');
	await server.fetchApi('/mcp', {
		method: 'POST',
		headers: { ...headers, Authorization: `Bearer ${agent.token}` },
		body: JSON.stringify(body),
	});
	expect(await used(ana.userId)).toBe(1000);
	const row = await server.DB.prepare('SELECT resets_at FROM attempts WHERE key = ?')
		.bind(`agent-rows:${ana.userId}`)
		.first<{ resets_at: number }>();
	expect(row?.resets_at).toBe(midnight());
});

test('an agent in a loop is stopped until 00:00 UTC, and nobody else is', async () => {
	const end = midnight();
	vi.useFakeTimers({ toFake: ['Date'], now: end - 600_000 });
	await setUsed(ana.userId, PERSON - RESERVED);
	await use('list_routines');
	const full = PERSON - RESERVED + 500;
	expect(await used(ana.userId)).toBe(full);
	const all = await used('all');
	const { isError, text } = await raw('list_routines', {});
	expect(isError).toBe(true);
	expect(text).toContain(LIMIT);
	expect(text).toContain('00:00 UTC');
	expect(await used(ana.userId), 'a refused call writes nothing').toBe(full);
	expect(await used('all')).toBe(all);
	await use('list_routines', {}, other);
	vi.setSystemTime(end + 1000);
	await use('list_routines');
	expect(await used(ana.userId)).toBe(500);
});

test('everybody together has a limit too', async () => {
	await setUsed('all', EVERYBODY - RESERVED + 1);
	expect((await raw('list_routines', {})).text).toContain(LIMIT);
	expect(await used(ana.userId)).toBe(0);
	expect(await used('all')).toBe(EVERYBODY - RESERVED + 1);
	await server.DB.prepare('DELETE FROM attempts').run();
	await use('list_routines');
});

test('calls sent together can not pass the limit', async () => {
	for (const [who, limit] of [
		[ana.userId, PERSON],
		['all', EVERYBODY],
	] as const) {
		await server.DB.prepare('DELETE FROM attempts').run();
		await setUsed(who, limit - 2 * RESERVED);
		const calls = await Promise.all(Array.from({ length: 8 }, () => raw('list_routines', {})));
		const passed = calls.filter(({ isError }) => !isError).length;
		// One that ends early makes room again, so a few may follow, one after the other.
		expect(passed, who).toBeGreaterThanOrEqual(2);
		expect(await used(who), who).toBe(limit - 2 * RESERVED + passed * 500);
		const second = who === 'all' ? ana.userId : 'all';
		expect(await used(second), 'both count the same').toBe(passed * 500);
	}
});

test('a call that fails on our side still counts', async () => {
	const { DB } = server.env;
	server.env.DB = {
		prepare(sql: string) {
			if (/FROM records/.test(sql)) throw new Error('down');
			return DB.prepare(sql);
		},
	} as unknown as D1Database;
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		const { body, headers } = legacy('tools/call', { name: 'list_routines', arguments: {} });
		await server.fetchApi('/mcp', {
			method: 'POST',
			headers: { ...headers, Authorization: `Bearer ${agent.token}` },
			body: JSON.stringify(body),
		});
	} finally {
		server.env.DB = DB;
		error.mockRestore();
	}
	expect(await used(ana.userId)).toBe(RESERVED);
});

test('an answer is not lost when its cost can not be saved', async () => {
	const { DB } = server.env;
	server.env.DB = {
		prepare(sql: string) {
			if (/UPDATE attempts/i.test(sql) && !/INSERT/i.test(sql)) throw new Error('down');
			return DB.prepare(sql);
		},
	} as unknown as D1Database;
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		expect(await use('list_routines')).toEqual({ routines: [] });
		expect(error).toHaveBeenCalled();
	} finally {
		server.env.DB = DB;
		error.mockRestore();
	}
	expect(await used(ana.userId)).toBe(RESERVED);
});

test('a client that hangs up still has its call settled', async () => {
	server.waiting.length = 0;
	let finish = () => {};
	const held = new Promise<void>((resolve) => {
		finish = resolve;
	});
	const { DB } = server.env;
	server.env.DB = {
		prepare(sql: string) {
			const statement = DB.prepare(sql);
			if (!/FROM records/.test(sql)) return statement;
			return {
				bind: (...values: unknown[]) => ({
					async all() {
						await held;
						return statement.bind(...values).all();
					},
				}),
			};
		},
	} as unknown as D1Database;
	const answer = raw('list_routines', {});
	await vi.waitFor(() => expect(server.waiting).toHaveLength(1));
	finish();
	await Promise.all(server.waiting);
	server.env.DB = DB;
	expect(await used(ana.userId)).toBe(500);
	await answer;
});

test('a call that starts just before 00:00 UTC is settled in the day that counted it', async () => {
	const end = midnight();
	for (const who of [ana.userId, 'all']) await setUsed(who, 500);
	await server.DB.prepare('UPDATE attempts SET resets_at = ?')
		.bind(end + 86_400_000)
		.run();
	vi.useFakeTimers({ toFake: ['Date'], now: end - 1 });
	await use('list_routines');
	for (const who of [ana.userId, 'all']) expect(await used(who), who).toBe(1000);
});

test('a call that reads more than was reserved pays all of it', async () => {
	const { DB } = server.env;
	server.env.DB = {
		prepare(sql: string) {
			const statement = DB.prepare(sql);
			if (!/FROM records/.test(sql)) return statement;
			return {
				bind: (...values: unknown[]) => ({
					async all() {
						const result = await statement.bind(...values).all();
						return { ...result, meta: { ...result.meta, rows_read: 70_000 } };
					},
				}),
			};
		},
	} as unknown as D1Database;
	try {
		await use('list_routines');
	} finally {
		server.env.DB = DB;
	}
	expect(await used(ana.userId)).toBe(70_000);
	expect(await used('all')).toBe(70_000);
});

test('a call that is still running at 00:00 UTC does not change the new day', async () => {
	const end = midnight();
	vi.useFakeTimers({ toFake: ['Date'], now: end - 1000 });
	const { DB } = server.env;
	let held = false;
	server.env.DB = {
		prepare(sql: string) {
			const statement = DB.prepare(sql);
			if (held || !/FROM records/.test(sql)) return statement;
			held = true;
			return {
				bind: (...values: unknown[]) => ({
					async all() {
						server.env.DB = DB;
						vi.setSystemTime(end + 1000);
						await use('list_routines');
						return statement.bind(...values).all();
					},
				}),
			};
		},
	} as unknown as D1Database;
	try {
		await use('list_routines');
	} finally {
		server.env.DB = DB;
	}
	expect(held).toBe(true);
	for (const who of [ana.userId, 'all']) expect(await used(who), who).toBe(500);
});
