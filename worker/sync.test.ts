import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import {
	MAX_DOCUMENT_BYTES,
	MAX_DOCUMENTS,
	MAX_REQUEST_BYTES,
	PAGE,
	type SyncDocument,
} from '../src/lib/sync/protocol';
import {
	exerciseDocument,
	routineDocument,
	sharedSet,
	workoutDocument,
} from '../src/lib/sync/test/documents';
import { type Server, startServer } from './test/server';

let server: Server;
let owner: string;
/** Two phones of Ana's, and one of Bia's. */
let ana: string;
let anaToo: string;
let bia: string;

beforeAll(async () => {
	server = await startServer();
	owner = (await server.owner()).token;
}, 30_000);
beforeEach(async () => {
	const person = await server.invite(owner, 'Ana');
	ana = (await server.signIn(person.code)).token;
	anaToo = (await server.signIn(await server.newCode(owner, person.id))).token;
	bia = (await server.signIn((await server.invite(owner, 'Bia')).code)).token;
});
afterAll(() => server?.stop());

/** Everything a phone that starts empty gets, page by page. */
async function everything(token: string): Promise<SyncDocument[]> {
	const all: SyncDocument[] = [];
	let cursor = 0;
	for (;;) {
		const page = await server.sync(token, [], cursor);
		all.push(...page.documents);
		cursor = page.cursor;
		if (!page.more) return all;
	}
}

const rowsWritten = async () =>
	(await server.DB.prepare('SELECT total(seq) AS n, count(*) AS c FROM records').first()) as object;

test('a new phone gets everything, removed things included', async () => {
	const documents = [
		workoutDocument('w1'),
		workoutDocument('w2', { deleted: true, updatedAt: 9000 }),
		routineDocument('r'),
		exerciseDocument('e'),
	];
	const sent = await server.sync(ana, documents);
	expect(sent.results).toEqual(documents.map(({ kind, data }) => ({ kind, id: data.id })));
	expect(await everything(anaToo)).toEqual(documents);
});

test('a phone that is up to date does not get its own upload back', async () => {
	const first = await server.sync(ana, [workoutDocument('w1')]);
	expect(first).toMatchObject({ documents: [], more: false });
	const second = await server.sync(ana, [workoutDocument('w2')], first.cursor);
	expect(second.documents).toEqual([]);
	expect(await server.sync(ana, [], second.cursor)).toMatchObject({ documents: [], more: false });
	expect((await server.sync(anaToo)).documents).toHaveLength(2);
});

test('a phone that is behind gets what it missed, even while uploading', async () => {
	const { cursor } = await server.sync(ana, [workoutDocument('w1')]);
	await server.sync(anaToo, [workoutDocument('w2')]);
	const answer = await server.sync(ana, [workoutDocument('w3')], cursor);
	expect(answer.documents.map(({ data }) => data.id)).toContain('w2');
	expect((await server.sync(ana, [], answer.cursor)).documents).toEqual([]);
});

test('sending the same upload twice changes nothing the second time', async () => {
	const upload = [workoutDocument('w'), routineDocument('r'), exerciseDocument('e')];
	await server.sync(ana, upload);
	const [before, rows] = [await everything(anaToo), await rowsWritten()];
	const again = await server.sync(ana, upload);
	expect(again.results.map(({ document }) => document)).toEqual([undefined, undefined, undefined]);
	expect(await everything(anaToo)).toEqual(before);
	// Not even a new place in the order, so other phones have nothing to fetch.
	expect(await rowsWritten()).toEqual(rows);
});

test('an old upload that arrives late does not undo what came after it', async () => {
	const old = workoutDocument('w');
	await server.sync(ana, [old]);
	const removed = workoutDocument('w', { deleted: true, updatedAt: 2001 });
	await server.sync(anaToo, [removed]);
	const { results } = await server.sync(ana, [old]);
	expect(results[0]?.document).toEqual(removed);
	expect(await everything(anaToo)).toEqual([removed]);
});

test('two phones that change the same workout keep each other’s sets', async () => {
	const set = (id: string) => sharedSet(id);
	await server.sync(ana, [workoutDocument('w', { sets: [set('1'), set('2')] })]);
	const { results } = await server.sync(anaToo, [
		workoutDocument('w', { sets: [set('1'), set('3')] }),
	]);
	const merged = workoutDocument('w', { sets: [set('1'), set('2'), set('3')] });
	expect(results[0]?.document).toEqual(merged);
	expect(await everything(ana)).toEqual([merged]);
});

test('uploads at the same moment lose nothing', async () => {
	const uploads = Array.from({ length: 6 }, (_, i) =>
		server.sync(i % 2 === 0 ? ana : anaToo, [
			workoutDocument('shared', { sets: [sharedSet(`set-${i}`)] }),
			workoutDocument(`own-${i}`),
		]),
	);
	await Promise.all(uploads);
	const all = await everything(ana);
	expect(all).toHaveLength(7);
	const shared = all.find(({ data }) => data.id === 'shared');
	expect(shared?.kind === 'workouts' && shared.data.sets.map(({ id }) => id)).toEqual(
		[0, 1, 2, 3, 4, 5].map((i) => `set-${i}`),
	);
	const { results } = await server.DB.prepare(
		'SELECT user_id, count(*) AS n, count(DISTINCT seq) AS places FROM records GROUP BY user_id',
	).all<{ n: number; places: number }>();
	for (const { n, places } of results) expect(places).toBe(n);
});

test('an upload that fails halfway saves nothing, and works when sent again', async () => {
	const upload = [workoutDocument('w1'), workoutDocument('w2')];
	const { DB } = server.env;
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	server.env.DB = {
		prepare: (sql: string) => DB.prepare(sql),
		batch: () => Promise.reject(new Error('D1 is gone')),
	} as unknown as D1Database;
	const failed = await server.call('POST', '/api/sync', {
		token: ana,
		body: { cursor: 0, documents: upload },
	});
	expect(failed.status).toBeGreaterThanOrEqual(500);
	expect(await failed.text()).not.toContain('D1 is gone');
	server.env.DB = DB;
	logged.mockRestore();
	expect(await everything(anaToo)).toEqual([]);
	await server.sync(ana, upload);
	expect(await everything(anaToo)).toEqual(upload);
});

test('the log of a failed query holds nothing about the person', async () => {
	const { DB } = server.env;
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	server.env.DB = {
		prepare: () => {
			const statement = {
				bind: () => statement,
				raw: () => Promise.reject(new Error('D1 is gone')),
				all: () => Promise.reject(new Error('D1 is gone')),
				run: () => Promise.reject(new Error('D1 is gone')),
				first: () => Promise.reject(new Error('D1 is gone')),
			};
			return statement;
		},
	} as unknown as D1Database;
	const failed = await server.call('POST', '/api/sync', {
		token: ana,
		body: { cursor: 0, documents: [] },
	});
	server.env.DB = DB;
	const text = logged.mock.calls
		.flat()
		.map((one) => String(one))
		.join();
	logged.mockRestore();
	expect(failed.status).toBe(500);
	expect(text).toContain('D1 is gone');
	expect(text).not.toContain('params');
});

test('a page ends where the next one starts', async () => {
	const ids = Array.from({ length: PAGE * 2 + 5 }, (_, i) => `w${String(i).padStart(3, '0')}`);
	for (let i = 0; i < ids.length; i += MAX_DOCUMENTS) {
		await server.sync(
			ana,
			ids.slice(i, i + MAX_DOCUMENTS).map((id) => workoutDocument(id)),
		);
	}
	const first = await server.sync(anaToo);
	expect(first).toMatchObject({ more: true });
	expect(first.documents).toHaveLength(PAGE);
	// One changed while the phone was downloading comes again, at the end.
	const changed = workoutDocument('w000', { name: 'Changed', updatedAt: 9000 });
	await server.sync(ana, [changed]);
	const rest: SyncDocument[] = [];
	let { cursor } = first;
	for (let more = true; more; ) {
		const page = await server.sync(anaToo, [], cursor);
		rest.push(...page.documents);
		({ cursor, more } = page);
	}
	expect(rest).toHaveLength(PAGE + 6);
	expect(rest.at(-1)).toEqual(changed);
});

test('a server that was restored to an earlier day tells the phone to start again', async () => {
	await server.sync(ana, [workoutDocument('w')]);
	const answer = await server.sync(ana, [], 5000);
	expect(answer.cursor).toBeLessThan(5000);
	expect(answer.documents).toHaveLength(1);
});

test('nobody can read what another person saved', async () => {
	await server.sync(ana, [workoutDocument('secret'), routineDocument('r'), exerciseDocument('e')]);
	expect(await everything(bia)).toEqual([]);
	expect(await everything(owner)).toEqual([]);
	// Nor by asking with the same id.
	const { results, documents } = await server.sync(bia, [
		workoutDocument('secret', { name: 'Mine', updatedAt: 1, sets: [] }),
	]);
	expect(results[0]?.document).toBeUndefined();
	expect(JSON.stringify(documents)).not.toContain('Push A');
});

test('nobody can change or delete what another person saved', async () => {
	const saved = [workoutDocument('w'), routineDocument('r')];
	await server.sync(ana, saved);
	await server.sync(bia, [
		workoutDocument('w', { deleted: true, updatedAt: 9e12, sets: [] }),
		routineDocument('r', { deleted: true, updatedAt: 9e12 }),
	]);
	await server.sync(bia, [
		{
			kind: 'workouts',
			data: {
				...workoutDocument('w').data,
				updatedAt: 9e12,
				userId: 'ana',
				user_id: 'ana',
			} as never,
		},
	]);
	expect(await everything(anaToo)).toEqual(saved);
});

test('one bad document is refused by itself and the others are saved', async () => {
	const mine = { name: 'Mine', exercises: [], updatedAt: 999, deleted: false };
	const agent = { name: 'Claude', times: [1000], mine };
	const good = [
		workoutDocument('good'),
		{ kind: 'routines' as const, data: { ...routineDocument('r').data, agent } },
	];
	const workout = workoutDocument('bad').data;
	const set = sharedSet('s');
	const bad: unknown[] = [
		{ kind: 'users', data: workout },
		{ kind: 'constructor', data: workout },
		{ kind: 'workouts', data: null },
		{ kind: 'workouts', data: { ...workout, id: '' } },
		{ kind: 'workouts', data: { ...workout, id: 'x'.repeat(500) } },
		{ kind: 'workouts', data: { ...workout, id: 5 } },
		// Still under way.
		{ kind: 'workouts', data: { ...workout, finishedAt: 0 } },
		{ kind: 'workouts', data: { ...workout, updatedAt: 'late' } },
		{ kind: 'workouts', data: { ...workout, updatedAt: -1 } },
		{ kind: 'workouts', data: { ...workout, updatedAt: 1.5 } },
		// No phone could ever write a later time.
		{ kind: 'workouts', data: { ...workout, updatedAt: Number.MAX_SAFE_INTEGER } },
		{ kind: 'workouts', data: { ...workout, deleted: 'no' } },
		{ kind: 'workouts', data: { ...workout, exerciseIds: [5] } },
		{ kind: 'workouts', data: { ...workout, sets: 'all' } },
		{ kind: 'workouts', data: { ...workout, sets: [{ ...set, weight: 'heavy' }] } },
		{ kind: 'workouts', data: { ...workout, sets: [{ ...set, kind: 'distance' }] } },
		{ kind: 'workouts', data: { ...workout, sets: [set, set] } },
		{ kind: 'workouts', data: { ...workout, name: 'x'.repeat(MAX_DOCUMENT_BYTES) } },
		{ kind: 'routines', data: { ...routineDocument('r2').data, exercises: [{ sets: 1 }] } },
		// Each would lose the version on screen or the person's own.
		...[
			'Claude',
			{ ...agent, times: [] },
			{ ...agent, mine: null },
			{ ...agent, undone: 'yes' },
			{ ...agent, mine: { ...agent.mine, updatedAt: 1000 } },
			{ ...agent, mine: { ...agent.mine, exercises: [{ sets: 1 }] } },
		].map((bad) => ({ kind: 'routines', data: { ...routineDocument('r3').data, agent: bad } })),
		{ kind: 'customExercises', data: { ...exerciseDocument('e').data, primaryMuscles: 'all' } },
	];
	const documents = [good[0], ...bad, good[1]] as SyncDocument[];
	const { results } = await server.sync(ana, documents);
	expect(results).toHaveLength(documents.length);
	expect(results.map(({ refused }) => refused ?? false)).toEqual([
		false,
		...bad.map(() => true),
		false,
	]);
	expect(await everything(anaToo)).toEqual(good);
});

test('the same document twice in one upload is merged too', async () => {
	await server.sync(ana, [
		workoutDocument('w', { sets: [sharedSet('1')] }),
		workoutDocument('w', { sets: [sharedSet('2')] }),
	]);
	expect(await everything(anaToo)).toEqual([
		workoutDocument('w', { sets: [sharedSet('1'), sharedSet('2')] }),
	]);
});

test('sets come back sorted, however they were sent', async () => {
	await server.sync(ana, [workoutDocument('w', { sets: [sharedSet('2'), sharedSet('1')] })]);
	expect(await everything(anaToo)).toEqual([
		workoutDocument('w', { sets: [sharedSet('1'), sharedSet('2')] }),
	]);
});

test('text that looks like SQL or JSON is only text', async () => {
	const name = `'); DROP TABLE records; -- "}],"cursor":0,` + '\u2028\\"é🏋️';
	const document = workoutDocument('w\'"\\', { name });
	await server.sync(ana, [document]);
	expect(await everything(anaToo)).toEqual([document]);
});

test('requests that make no sense or are too large are refused whole', async () => {
	const send = async (body: unknown) =>
		(await server.call('POST', '/api/sync', { token: ana, body })).status;
	for (const body of [
		'',
		'{',
		'null',
		[],
		{},
		{ cursor: 0 },
		{ cursor: -1, documents: [] },
		{ cursor: 1.5, documents: [] },
		{ cursor: '0', documents: [] },
		{ cursor: 0, documents: {} },
	]) {
		expect(await send(body), JSON.stringify(body)).toBe(400);
	}
	const many = Array.from({ length: MAX_DOCUMENTS + 1 }, (_, i) => routineDocument(`r${i}`));
	expect(await send({ cursor: 0, documents: many })).toBe(400);
	expect(await send(`{"cursor":0,"documents":[],"x":"${'x'.repeat(MAX_REQUEST_BYTES)}"}`)).toBe(
		413,
	);
	expect(await everything(ana)).toEqual([]);
});
