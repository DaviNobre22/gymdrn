import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { RoutineExercise } from '../src/lib/db/types';
import { MAX_DOCUMENT_BYTES, type SharedRoutine } from '../src/lib/sync/protocol';
import { exerciseDocument, routineDocument, workoutDocument } from '../src/lib/sync/test/documents';
import { parseWeight } from '../src/lib/workout/values';
import { type Agent, legacy } from './test/agent';
import { type Server, startServer } from './test/server';

const SQUAT = 'Barbell_Squat';
const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
const PLANK = 'Plank';

let server: Server;
let owner: string;
let ana: { token: string; userId: string };
let bia: { token: string; userId: string };
let agent: Agent;

beforeAll(async () => {
	server = await startServer();
	owner = (await server.owner()).token;
}, 30_000);
beforeEach(async () => {
	ana = await server.signIn((await server.invite(owner, 'Ana')).code);
	bia = await server.signIn((await server.invite(owner, 'Bia')).code);
	agent = await server.connectAgent(ana.userId, 'Claude', true);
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
		result: { isError?: boolean; content: { text: string }[] };
	};
	return { isError: result.isError === true, text: result.content[0]?.text ?? '' };
}

// biome-ignore lint/suspicious/noExplicitAny: whatever the tool says is what is being checked
async function use(name: string, args: unknown = {}, who = agent): Promise<any> {
	const { isError, text } = await raw(name, args, who);
	expect(isError, text).toBe(false);
	return JSON.parse(text);
}

async function refused(name: string, args: unknown, who = agent): Promise<string> {
	const before = await everything();
	const { isError, text } = await raw(name, args, who);
	expect(isError, `${name} ${JSON.stringify(args).slice(0, 200)}: ${text}`).toBe(true);
	expect(await everything(), 'a refusal writes nothing').toEqual(before);
	return text;
}

/** Every record of everybody, as the database has it. */
async function everything() {
	const { results } = await server.DB.prepare(
		'SELECT user_id, kind, id, seq, data FROM records ORDER BY user_id, kind, id',
	).all<{ user_id: string; kind: string; id: string; seq: number; data: string }>();
	return results;
}

async function routines(token = ana.token): Promise<SharedRoutine[]> {
	const { documents } = await server.sync(token);
	return documents.flatMap((one) => (one.kind === 'routines' ? [one.data] : []));
}

async function stored(id: string): Promise<SharedRoutine> {
	const found = (await routines()).find((routine) => routine.id === id);
	if (!found) throw new Error(`No routine ${id}`);
	return found;
}

const exercises: RoutineExercise[] = [
	{ exerciseId: SQUAT, sets: [{ kind: 'weight', weight: 80, reps: 5, seconds: null }] },
];
const legs = (more: Partial<SharedRoutine> = {}) => {
	const document = routineDocument('legs', { name: 'Legs' });
	return { ...document, data: { ...document.data, exercises, ...more } };
};
const at = (ms: number) => new Date(ms).toISOString();

test('a new routine goes last, is marked as the agent’s, and undoing it removes it', async () => {
	await server.sync(ana.token, [
		legs({ order: 4 }),
		routineDocument('gone', { order: 9, deleted: true }),
	]);
	const made = await use('create_routine', {
		name: '  Push ',
		exercises: [
			{ exerciseId: BENCH, sets: [{ weight: 60, reps: 8 }, { reps: 8 }, {}] },
			{ exerciseId: PLANK, sets: [{ seconds: 45 }] },
		],
	});
	const saved = await stored(made.id);
	const empty = { weight: null, reps: null, seconds: null };
	expect(saved).toMatchObject({
		name: 'Push',
		order: 5,
		deleted: false,
		exercises: [
			{
				exerciseId: BENCH,
				sets: [
					{ kind: 'weight', weight: 60, reps: 8, seconds: null },
					{ kind: 'weight', weight: null, reps: 8, seconds: null },
					{ kind: 'weight', ...empty },
				],
			},
			{ exerciseId: PLANK, sets: [{ kind: 'time', ...empty, seconds: 45 }] },
		],
		agent: { name: 'Claude', times: [saved.updatedAt], mine: { deleted: true } },
	});
	expect(made).toEqual(await use('get_routine', { id: made.id }));
	expect(made.exercises[0]).toMatchObject({ exerciseId: BENCH, en: expect.any(String) });
});

test('a change keeps the person’s version and place, and what is not sent stays', async () => {
	await server.sync(ana.token, [legs({ order: 3, orderedAt: 700 })]);
	const renamed = await use('update_routine', { id: 'legs', basedOn: at(1000), name: 'Leg day' });
	expect(renamed).toMatchObject({ name: 'Leg day', exercises: [{ exerciseId: SQUAT }] });
	const next = [
		{ exerciseId: PLANK, sets: [{ seconds: 30 }] },
		{ exerciseId: SQUAT, sets: [{ weight: null, reps: 8 }] },
	];
	const changed = await use('update_routine', {
		id: 'legs',
		basedOn: renamed.updatedAt,
		exercises: next,
	});
	const saved = await stored('legs');
	expect(saved).toMatchObject({
		name: 'Leg day',
		order: 3,
		orderedAt: 700,
		exercises: [{ exerciseId: PLANK }, { exerciseId: SQUAT }],
		agent: {
			name: 'Claude',
			times: [Date.parse(renamed.updatedAt), Date.parse(changed.updatedAt)],
			mine: { name: 'Legs', exercises, updatedAt: 1000, deleted: false },
		},
	});
});

test('the same request again gives the same answer and writes nothing', async () => {
	await server.sync(ana.token, [legs()]);
	const create = { name: 'Push', exercises: [{ exerciseId: BENCH, sets: [{ reps: 8 }] }] };
	const update = { id: 'legs', basedOn: at(1000), name: 'Leg day' };
	for (const [name, args] of [
		['create_routine', create],
		['update_routine', update],
	] as const) {
		const first = await use(name, args);
		const after = await everything();
		expect(await use(name, args), name).toEqual(first);
		expect(await everything(), name).toEqual(after);
	}
	const body = { ...create, name: 'Pull' };
	const answers = await Promise.all([1, 2, 3].map(() => use('create_routine', body)));
	expect(new Set(answers.map(({ id }) => id)).size, 'also when sent together').toBe(1);
	expect((await routines()).filter(({ name }) => name === 'Pull')).toHaveLength(1);
	const other = { name: 'Push', exercises: [{ exerciseId: BENCH, sets: [{ reps: 9 }] }] };
	await use('create_routine', other);
	expect((await routines()).filter(({ name }) => name === 'Push')).toHaveLength(2);
});

test('a change based on an old version is refused, also when both come at once', async () => {
	await server.sync(ana.token, [legs()]);
	const edited = legs({ name: 'Mine', updatedAt: 2000 });
	await server.sync(ana.token, [edited]);
	const text = await refused('update_routine', { id: 'legs', basedOn: at(1000), name: 'Old' });
	expect(text).toContain('get_routine');

	const { DB } = server.env;
	let held = false;
	// The phone's edit lands between the agent's reading and its writing.
	server.env.DB = {
		prepare: DB.prepare.bind(DB),
		async batch(statements: D1PreparedStatement[]) {
			const results = await DB.batch(statements);
			if (!held && statements.length === 3) {
				held = true;
				server.env.DB = DB;
				await server.sync(ana.token, [legs({ name: 'Newer', updatedAt: 3000 })]);
			}
			return results;
		},
	} as unknown as D1Database;
	try {
		const late = await raw('update_routine', { id: 'legs', basedOn: at(2000), name: 'Late' });
		expect(late.isError, late.text).toBe(true);
	} finally {
		server.env.DB = DB;
	}
	expect(held).toBe(true);
	expect(await stored('legs')).toMatchObject({ name: 'Newer', updatedAt: 3000 });
});

test('a change wins over what it replaces even when a phone’s clock is a year ahead', async () => {
	const ahead = Date.now() + 365 * 86_400_000;
	await server.sync(ana.token, [legs({ updatedAt: ahead })]);
	const { updatedAt } = await use('update_routine', {
		id: 'legs',
		basedOn: at(ahead),
		name: 'New',
	});
	expect(Date.parse(updatedAt)).toBeGreaterThan(ahead);
	// The phone sends what it still has.
	await server.sync(ana.token, [legs({ updatedAt: ahead })]);
	expect(await stored('legs')).toMatchObject({ name: 'New' });
});

test('an unknown exercise is refused, with the ones it may have meant', async () => {
	await server.sync(ana.token, [
		exerciseDocument('sled'),
		exerciseDocument('old', { deleted: true }),
	]);
	await server.sync(bia.token, [exerciseDocument('of-bia')]);
	const create = (exerciseId: string) => ({
		name: 'Push',
		exercises: [{ exerciseId, sets: [{}] }],
	});
	const text = await refused('create_routine', create('barbell squats'));
	expect(text).toContain('barbell squats');
	expect(text).toContain(SQUAT);
	expect(text).toContain('search_exercises');
	for (const id of ['old', 'of-bia', 'constructor']) await refused('create_routine', create(id));
	await use('create_routine', create('sled'));
});

test('a routine goes back in as it was read, whatever became of its exercises', async () => {
	const sets = (kind: 'weight' | 'reps') => [{ kind, weight: null, reps: 8, seconds: null }];
	await server.sync(ana.token, [
		exerciseDocument('old', { deleted: true }),
		legs({
			exercises: [
				{ exerciseId: 'old', sets: sets('reps') },
				{ exerciseId: 'never-synced', sets: sets('weight') },
				// Measured in another way since.
				{ exerciseId: SQUAT, sets: [...sets('reps'), ...sets('weight')] },
			],
		}),
	]);
	const { exercises: read, updatedAt } = await use('get_routine', { id: 'legs' });
	const sent = read.map(({ exerciseId, sets }: RoutineExercise) => ({ exerciseId, sets }));
	const before = await stored('legs');
	await use('update_routine', { id: 'legs', basedOn: updatedAt, name: 'Same', exercises: sent });
	expect((await stored('legs')).exercises).toEqual(before.exercises);
});

test('an agent approved for reading only can not write, and is told what to do', async () => {
	await server.sync(ana.token, [legs()]);
	const reader = await server.connectAgent(ana.userId);
	for (const [name, args] of [
		['create_routine', { name: 'Push', exercises: [{ exerciseId: BENCH, sets: [{}] }] }],
		['update_routine', { id: 'legs', basedOn: at(1000), name: 'X' }],
	] as const) {
		expect(await refused(name, args, reader)).toMatch(/read.*connect/is);
	}
	expect((await raw('get_routine', { id: 'legs' }, reader)).isError).toBe(false);
});

test('an agent disconnected in the middle of a change writes nothing', async () => {
	await server.sync(ana.token, [legs()]);
	const before = await everything();
	const { DB } = server.env;
	server.env.DB = {
		prepare: DB.prepare.bind(DB),
		async batch(statements: D1PreparedStatement[]) {
			server.env.DB = DB;
			const results = await DB.batch(statements);
			await DB.prepare('DELETE FROM agents WHERE id = ?').bind(agent.id).run();
			return results;
		},
	} as unknown as D1Database;
	try {
		const args = { id: 'legs', basedOn: at(1000), name: 'X' };
		expect((await raw('update_routine', args)).isError).toBe(true);
	} finally {
		server.env.DB = DB;
	}
	expect(await everything()).toEqual(before);
});

test('no tool writes a workout, a set, an exercise or the data of somebody else', async () => {
	const mine = [legs(), workoutDocument('w1'), exerciseDocument('sled')];
	await server.sync(ana.token, mine);
	await server.sync(bia.token, [
		{ ...legs(), data: { ...legs().data, id: 'of-bia' } },
		workoutDocument('w2'),
	]);
	const others = async () =>
		(await everything()).filter((row) => row.user_id !== ana.userId || row.kind !== 'routines');
	const before = await others();
	const { body, headers } = legacy('tools/list');
	const listed = await server.fetchApi('/mcp', {
		method: 'POST',
		headers: { ...headers, Authorization: `Bearer ${agent.token}` },
		body: JSON.stringify(body),
	});
	const { result } = (await listed.json()) as { result: { tools: { name: string }[] } };
	const content = { name: 'X', exercises: [{ exerciseId: SQUAT, sets: [{ reps: 1 }] }] };
	for (const { name } of result.tools) {
		await raw(name, content);
		for (const id of ['w1', 'w1-1', 'w2', 'of-bia', 'sled', 'legs']) {
			const args = { id, basedOn: at(id.startsWith('w') ? 2000 : 1000), ...content };
			await raw(name, args);
			await raw(name, { ...args, user_id: bia.userId, kind: 'workouts' });
		}
	}
	expect(await others()).toEqual(before);
	expect((await stored('legs')).name, 'it did try').toBe('X');
}, 30_000);

test('a removed, unknown or empty routine is refused, and so is what makes no sense', async () => {
	await server.sync(ana.token, [legs(), routineDocument('gone', { deleted: true })]);
	const base = { id: 'legs', basedOn: at(1000) };
	const set = (value: unknown) => ({
		...base,
		exercises: [{ exerciseId: SQUAT, sets: [value] }],
	});
	const one = { exerciseId: SQUAT, sets: [{}] };
	for (const args of [
		{ ...base, id: 'gone', name: 'X' },
		{ ...base, id: 'nobody', name: 'X' },
		{ id: 'legs', name: 'X' },
		{ ...base, basedOn: 'yesterday', name: 'X' },
		{ ...base, basedOn: 1000, name: 'X' },
		base,
		{ ...base, name: '  ' },
		{ ...base, name: 'x'.repeat(101) },
		{ ...base, name: 1 },
		{ ...base, name: 'X', deleted: true },
		{ ...base, exercises: [] },
		{ ...base, exercises: {} },
		{ ...base, exercises: [null] },
		{ ...base, exercises: [one, one] },
		{ ...base, exercises: [{ ...one, sets: [] }] },
		{ ...base, exercises: [{ ...one, sets: Array(51).fill({}) }] },
		{ ...base, exercises: [{ ...one, en: 'Squat' }] },
		set(null),
		set({ weight: -1 }),
		set({ weight: '80' }),
		set({ weight: 10_000 }),
		set({ reps: 0 }),
		set({ reps: 2.5 }),
		set({ seconds: 30 }),
		set({ reps: 5, rpe: 8 }),
	]) {
		expect((await refused('update_routine', args)).length).toBeGreaterThan(10);
	}
	await refused('create_routine', { name: 'X' });
	await refused('create_routine', { exercises: [one] });
	await refused('create_routine', { name: 'X', exercises: [one], id: 'legs' });
});

test('a routine that phones could not send back is never saved', async () => {
	const full = Array.from({ length: 800 }, (_, i) => ({
		exerciseId: `exercise-${i}`,
		sets: Array(2).fill({ kind: 'weight', weight: 80, reps: 5, seconds: null }),
	}));
	const document = legs({ exercises: full });
	const size = JSON.stringify(document).length;
	expect(size).toBeGreaterThan(MAX_DOCUMENT_BYTES / 2);
	expect(size).toBeLessThan(MAX_DOCUMENT_BYTES);
	const { results } = await server.sync(ana.token, [document]);
	expect(results[0]?.refused).toBeUndefined();
	expect(await refused('update_routine', { id: 'legs', basedOn: at(1000), name: 'X' })).toMatch(
		/too (big|large)/i,
	);
});

test('a weight is saved as the app can take it, and 225 lb fits', async () => {
	const asked = (weight: number) => ({
		name: 'Push',
		exercises: [{ exerciseId: BENCH, sets: [{ weight, reps: 5 }] }],
	});
	const made = await use('create_routine', asked(102.058));
	expect(made.exercises[0].sets).toEqual([{ weight: 102.06, reps: 5 }]);
	expect(parseWeight(String(made.exercises[0].sets[0].weight))).toBe(102.06);
	expect((await use('create_routine', asked(102.058))).id).toBe(made.id);
	await refused('create_routine', asked(9999.999));
});

test('a set with no numbers is measured as the exercise is now, also when sent again', async () => {
	const sets = (...kinds: ('weight' | 'reps' | 'time')[]) =>
		kinds.map((kind) => ({ kind, weight: null, reps: null, seconds: null }));
	await server.sync(ana.token, [
		exerciseDocument('sled'),
		legs({
			exercises: [
				{ exerciseId: 'sled', sets: sets('reps') },
				{ exerciseId: 'gone', sets: sets('time', 'reps') },
			],
		}),
	]);
	const args = {
		id: 'legs',
		basedOn: at(1000),
		exercises: [
			{ exerciseId: 'sled', sets: [{ seconds: 30 }, {}] },
			{ exerciseId: 'gone', sets: [{ seconds: 30 }, {}] },
		],
	};
	const first = await use('update_routine', args);
	const saved = (await stored('legs')).exercises;
	expect(saved[0]?.sets.map(({ kind }) => kind)).toEqual(['time', 'time']);
	expect(await use('update_routine', args)).toEqual(first);
});

test('a change whose undo could not leave the phone is never saved', async () => {
	const big = Array.from({ length: 700 }, (_, i) => ({
		exerciseId: `exercise-${i}`,
		sets: Array(2).fill({ kind: 'weight', weight: 80, reps: 5, seconds: null }),
	}));
	await server.sync(ana.token, [legs({ exercises: big })]);
	const small = [{ exerciseId: SQUAT, sets: [{}] }];
	const args = { id: 'legs', basedOn: at(1000), exercises: small };
	expect(await refused('update_routine', args)).toMatch(/too big/);
});

test('an agent can make 100 changes a day, and only changes count', async () => {
	await server.sync(ana.token, [legs()]);
	const tomorrow = new Date().setUTCHours(24, 0, 0, 0);
	await server.DB.prepare('INSERT INTO attempts (key, count, resets_at) VALUES (?, 99, ?)')
		.bind(`agent-changes:${ana.userId}`, tomorrow)
		.run();
	const last = { id: 'legs', basedOn: at(1000), name: 'Last' };
	const { updatedAt } = await use('update_routine', last);
	const more = { id: 'legs', basedOn: updatedAt, name: 'One more' };
	expect(await refused('update_routine', more)).toContain('00:00 UTC');
	await use('update_routine', last);
	await use('get_routine', { id: 'legs' });
	vi.useFakeTimers({ toFake: ['Date'], now: tomorrow + 1000 });
	await use('update_routine', more);
});
