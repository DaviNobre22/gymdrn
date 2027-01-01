import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { newId, openDatabase } from '#lib/db/database.ts';
import {
	type CustomExercise,
	type Database,
	OPEN,
	type Routine,
	type Unstamped,
	type Workout,
	type WorkoutSet,
} from '#lib/db/types.ts';
import { PastWorkout } from '#lib/history/past-workout.svelte.ts';
import { agentOf } from '#lib/routines/agent-undo.ts';
import { moveRoutine, RoutineEditor } from '#lib/routines/editor.svelte.ts';
import { type AgentEdit, changeByAgent, routineByAgent } from './agent-change';
import { createEngine } from './engine';
import { MAX_DOCUMENT_BYTES, type SyncDocument, type SyncResponse } from './protocol';
import { sharedSet, workoutDocument } from './test/documents';

// The routine screens use the app's one database: whichever phone is in hand.
const inHand = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('#lib/db/index.ts', () => ({ database: async () => inHand.db }));

type Send = (path: string, init?: RequestInit) => Promise<Response>;

interface TestServer {
	owner(): Promise<{ token: string; userId: string }>;
	invite(ownerToken: string, name?: string): Promise<{ id: string; code: string }>;
	newCode(ownerToken: string, userId: string): Promise<string>;
	signIn(code: string): Promise<{ token: string }>;
	sync(token: string, documents?: SyncDocument[], cursor?: number): Promise<SyncResponse>;
	call(method: string, path: string, more?: { token?: string }): Promise<Response>;
	connectAgent(userId: string, name: string, canWrite: boolean): Promise<{ token: string }>;
	fetchApi: Send;
	DB: { prepare(sql: string): { run(): Promise<unknown> } };
	stop(): Promise<void>;
}

let server: TestServer;
let owner: string;
let ana: string;
const open: Database[] = [];

beforeAll(async () => {
	// By a name TypeScript doesn't follow: the server is checked with its own types.
	const path = '../../../worker/test/server.ts';
	server = await ((await import(path)) as { startServer(): Promise<TestServer> }).startServer();
	owner = (await server.owner()).token;
}, 30_000);

beforeEach(async () => {
	ana = (await server.invite(owner, 'Ana')).id;
});

afterEach(() => {
	vi.useRealTimers();
	for (const db of open.splice(0)) db.close();
});

afterAll(() => server?.stop());

/** A phone with its own database and a signal that can be made to fail. */
async function newPhone() {
	const db = await openDatabase(`phone-${newId()}`);
	open.push(db);
	const signal: { send: Send; requests: string[] } = { send: server.fetchApi, requests: [] };
	const send: Send = (path, init) => {
		signal.requests.push(path);
		return signal.send(path, init);
	};
	const received = vi.fn();
	const engine = createEngine(db, { send, onReceived: received });
	return { db, engine, signal, send, received };
}

type TestPhone = Awaited<ReturnType<typeof newPhone>>;

async function signedIn(userId = ana): Promise<TestPhone> {
	const phone = await newPhone();
	expect(await phone.engine.signIn(await server.newCode(owner, userId), 'iPhone')).toBe('ok');
	return phone;
}

const noSignal: Send = () => Promise.reject(new TypeError('Failed to fetch'));

/** The server does it, and the phone never hears. */
const answerLost: Send = async (path, init) => {
	await server.fetchApi(path, init);
	throw new TypeError('Failed to fetch');
};

const workout = (more: Partial<Workout> = {}): Unstamped<Workout> => ({
	id: newId(),
	name: 'Push A',
	startedAt: 1000,
	finishedAt: 2000,
	exerciseIds: ['bench'],
	...more,
});

const set = (workoutId: string, more: Partial<WorkoutSet> = {}): Unstamped<WorkoutSet> => ({
	id: newId(),
	workoutId,
	exerciseId: 'bench',
	order: 0,
	kind: 'weight',
	weight: 80,
	reps: 8,
	seconds: null,
	doneAt: 1500,
	...more,
});

const routine = (more: Partial<Routine> = {}): Unstamped<Routine> => ({
	id: newId(),
	name: 'Push A',
	order: 0,
	exercises: [],
	...more,
});

const custom = (more: Partial<CustomExercise> = {}): Unstamped<CustomExercise> => ({
	id: newId(),
	name: 'Sled push',
	kind: 'time',
	equipment: null,
	primaryMuscles: [],
	secondaryMuscles: [],
	notes: '',
	...more,
});

async function saveWorkout(db: Database, sets = 2, more: Partial<Workout> = {}) {
	const w = workout(more);
	const rows = Array.from({ length: sets }, (_, order) => set(w.id, { order }));
	await db.save({ workouts: [w], sets: rows });
	return { ...w, sets: rows };
}

/** What a person can see on the phone. */
async function visible({ db }: TestPhone) {
	// Each phone counts for itself what it received.
	const workouts = (await db.finishedWorkouts()).map(({ received: _, ...row }) => row);
	const routines = (await db.list('routines')).map(({ received: _, ...row }) => row);
	return {
		workouts: await Promise.all(
			workouts
				.sort((a, b) => (a.id < b.id ? -1 : 1))
				.map(async (w) => ({
					...w,
					sets: (await db.setsOf(w.id)).sort((a, b) => (a.id < b.id ? -1 : 1)),
				})),
		),
		routines,
		customExercises: await db.list('customExercises'),
	};
}

/** Each syncs until nothing is left to tell the others. */
async function settle(...phones: TestPhone[]) {
	for (let round = 0; round < 3; round++) {
		for (const { engine } of phones) expect(await engine.run()).toBe('synced');
	}
}

async function correct({ db }: TestPhone, setId: string, weight: number) {
	const row = await db.get('sets', setId);
	const seen = row && (await db.get('workouts', row.workoutId));
	if (!row || !seen) throw new Error('No such set');
	await db.save({ sets: [{ ...row, weight }] }, {}, seen);
}

test('a new phone gets everything after signing in, also what was logged before there was an account', async () => {
	const first = await newPhone();
	await saveWorkout(first.db);
	await saveWorkout(first.db, 3);
	await first.db.save({ routines: [routine()], customExercises: [custom()] });
	expect((await first.engine.status()).waiting).toBe(4);
	expect(await first.engine.signIn(await server.newCode(owner, ana), 'iPhone')).toBe('ok');
	expect(await first.engine.run()).toBe('synced');
	expect(await first.engine.status()).toMatchObject({
		account: { userId: ana, name: 'Ana', isOwner: false },
		waiting: 0,
		refused: 0,
	});

	const second = await signedIn();
	expect(await second.engine.run()).toBe('synced');
	const seen = await visible(second);
	expect(seen.workouts).toHaveLength(2);
	expect(seen).toEqual(await visible(first));
	expect(second.received).toHaveBeenCalled();
	expect((await second.engine.status()).waiting).toBe(0);
});

test('changes and removals reach the other phone', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const [w, gone] = [await saveWorkout(a.db, 3), await saveWorkout(a.db)];
	const [r, c] = [routine(), custom()];
	await a.db.save({ routines: [r], customExercises: [c] });
	await settle(a, b);
	expect((await visible(b)).workouts).toHaveLength(2);

	const [first, second] = w.sets;
	if (!first || !second) throw new Error('No sets');
	await correct(b, first.id, 95);
	await b.db.save({}, { sets: [second.id] });
	await b.db.save({}, { workouts: [gone.id], routines: [r.id] });
	await b.db.save({ customExercises: [{ ...c, name: 'Sled pull' }] });
	await settle(b, a);
	const seen = await visible(a);
	expect(seen).toEqual(await visible(b));
	expect(seen.workouts).toHaveLength(1);
	expect(seen.workouts[0]?.sets).toHaveLength(2);
	expect(seen.workouts[0]?.sets.map(({ weight }) => weight).sort()).toEqual([80, 95]);
	expect(seen.routines).toEqual([]);
	expect(seen.customExercises).toMatchObject([{ name: 'Sled pull' }]);
	expect(await a.db.doneSets('bench')).toHaveLength(2);
});

test('with no signal nothing is lost, and it goes up later', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	a.signal.send = noSignal;
	await saveWorkout(a.db);
	expect(await a.engine.run()).toBe('offline');
	await saveWorkout(a.db);
	expect(await a.engine.status()).toMatchObject({ waiting: 2, ended: false });
	a.signal.send = server.fetchApi;
	await settle(a, b);
	expect((await visible(b)).workouts).toHaveLength(2);
	expect(await visible(a)).toEqual(await visible(b));
});

test('an upload whose answer is lost is sent again and changes nothing', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const w = await saveWorkout(a.db);
	a.signal.send = answerLost;
	expect(await a.engine.run()).toBe('offline');
	expect((await a.engine.status()).waiting).toBe(1);
	// Meanwhile the other phone got it, and removed it.
	await b.engine.run();
	await b.db.save({}, { workouts: [w.id] });
	await b.engine.run();
	a.signal.send = server.fetchApi;
	await settle(a, b);
	expect((await visible(a)).workouts).toEqual([]);
	expect((await visible(b)).workouts).toEqual([]);
});

test('a connection cut in the middle of many uploads goes on where it stopped', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const workouts = Array.from({ length: 260 }, () => workout());
	await a.db.save({ workouts, sets: workouts.map(({ id }) => set(id)) });
	let left = 2;
	a.signal.send = (path, init) => (left-- > 0 ? server.fetchApi(path, init) : noSignal(path, init));
	expect(await a.engine.run()).toBe('offline');
	const { waiting } = await a.engine.status();
	expect(waiting).toBeGreaterThan(0);
	expect(waiting).toBeLessThan(260);
	a.signal.send = server.fetchApi;
	await settle(a, b);
	const seen = await visible(b);
	expect(seen.workouts).toHaveLength(260);
	expect(seen.workouts.every(({ sets }) => sets.length === 1)).toBe(true);
}, 20_000);

test('a download that is cut goes on where it stopped', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const workouts = Array.from({ length: 130 }, () => workout());
	await a.db.save({ workouts, sets: workouts.map(({ id }) => set(id)) });
	await a.engine.run();
	let left = 1;
	b.signal.send = (path, init) => (left-- > 0 ? server.fetchApi(path, init) : noSignal(path, init));
	expect(await b.engine.run()).toBe('offline');
	b.signal.send = server.fetchApi;
	expect(await b.engine.run()).toBe('synced');
	expect(await visible(b)).toEqual(await visible(a));
}, 20_000);

test('a change made while the upload is on its way is not forgotten', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const w = await saveWorkout(a.db, 1);
	const setId = w.sets[0]?.id ?? '';
	let once = true;
	a.signal.send = async (path, init) => {
		const response = await server.fetchApi(path, init);
		if (once) {
			once = false;
			await correct(a, setId, 99);
		}
		return response;
	};
	await settle(a, b);
	expect((await b.db.get('sets', setId))?.weight).toBe(99);
	expect((await a.db.get('sets', setId))?.weight).toBe(99);
});

test('two phones that correct different sets of a workout keep both corrections', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const w = await saveWorkout(a.db, 3);
	await settle(a, b);
	const [first, second] = w.sets.map(({ id }) => id);
	if (!first || !second) throw new Error('No sets');
	await correct(a, first, 91);
	await correct(b, second, 92);
	await b.db.save({ sets: [set(w.id, { order: 3, weight: 93 })] });
	await settle(a, b);
	const seen = await visible(a);
	expect(seen).toEqual(await visible(b));
	expect(seen.workouts[0]?.sets.map(({ weight }) => weight).sort()).toEqual([80, 91, 92, 93]);
});

// Through the history screen's own code. The second phone acts later, without having seen the first.
type Past = (past: PastWorkout, ids: string[]) => Promise<unknown>;
const correctTo99 =
	(index: number): Past =>
	(past, ids) =>
		past.correct(ids[index] ?? '', { weight: 99, reps: 8, seconds: null });
const removeSet =
	(index: number): Past =>
	(past, ids) =>
		past.removeSet(ids[index] ?? '');
const removeAndUndo: Past = async (past, ids) => {
	await past.removeSet(ids[0] ?? '');
	return past.undo();
};
const rename: Past = (past) => past.rename('Renamed');

test.each<[string, Past, Past, string, number[]]>([
	[
		'one corrects a set, the other deletes the one before',
		correctTo99(1),
		removeSet(0),
		'Push A',
		[99, 80],
	],
	[
		'one corrects a set, the other deletes the last one',
		correctTo99(0),
		removeSet(2),
		'Push A',
		[99, 80],
	],
	[
		'one corrects a set, the other takes back a removal',
		correctTo99(1),
		removeAndUndo,
		'Push A',
		[80, 99, 80],
	],
	['one deletes a set, the other deletes another', removeSet(1), removeSet(0), 'Push A', [80]],
	['one renames it, the other corrects a set', rename, correctTo99(0), 'Renamed', [99, 80, 80]],
	['one renames it, the other deletes a set', rename, removeSet(0), 'Renamed', [80, 80]],
	['one corrects a set, the other renames it', correctTo99(0), rename, 'Renamed', [99, 80, 80]],
])('in a past workout, %s: both stay', async (_, first, second, name, weights) => {
	const [a, b] = [await signedIn(), await signedIn()];
	const w = await saveWorkout(a.db, 3);
	const ids = w.sets.map(({ id }) => id);
	await settle(a, b);
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1000 });
	for (const [phone, act] of [
		[a, first],
		[b, second],
	] as const) {
		inHand.db = phone.db;
		const past = new PastWorkout(w.id);
		await past.load();
		expect(await act(past, ids)).toBe('saved');
		vi.setSystemTime(Date.now() + 1000);
	}
	await settle(a, b);
	for (const { db } of [a, b]) {
		expect((await db.get('workouts', w.id))?.name).toBe(name);
		expect((await db.setsOf(w.id)).map(({ weight }) => weight)).toEqual(weights);
	}
});

test.each(['removing', 'putting back'] as const)(
	'a name that arrives while a past workout is open is not undone by %s a set',
	async (how) => {
		const [a, b] = [await signedIn(), await signedIn()];
		const w = await saveWorkout(a.db, 1);
		const other = set(w.id, { exerciseId: 'squat', order: 1 });
		await a.db.save({ workouts: [{ ...w, exerciseIds: ['bench', 'squat'] }], sets: [other] });
		await settle(a, b);
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1000 });
		inHand.db = a.db;
		const first = new PastWorkout(w.id);
		await first.load();
		expect(await first.rename('Renamed')).toBe('saved');
		vi.setSystemTime(Date.now() + 1000);
		inHand.db = b.db;
		const second = new PastWorkout(w.id);
		await second.load();
		expect(await second.correct(w.sets[0]?.id ?? '', { weight: 99, reps: 8, seconds: null })).toBe(
			'saved',
		);
		if (how === 'putting back') expect(await second.removeSet(other.id)).toBe('saved');
		await settle(a, b);
		vi.setSystemTime(Date.now() + 1000);
		const act = how === 'removing' ? second.removeSet(other.id) : second.undo();
		expect(await act).toBe('changed');
		await settle(a, b);
		for (const { db } of [a, b]) expect((await db.get('workouts', w.id))?.name).toBe('Renamed');
		expect(await visible(a)).toEqual(await visible(b));
	},
);

test.each([
	['deletion', [0, 1]],
	['correction', [1, 0]],
] as const)(
	'a workout deleted on one phone and then corrected on another comes back whole, the %s arriving first',
	async (_, order) => {
		const phones = [await signedIn(), await signedIn()] as const;
		const [a, b] = phones;
		const w = await saveWorkout(a.db, 3);
		await settle(a, b);
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1000 });
		await a.db.save({}, { workouts: [w.id] });
		vi.setSystemTime(Date.now() + 1000);
		await correct(b, w.sets[0]?.id ?? '', 99);
		for (const index of order) await phones[index].engine.run();
		await settle(a, b);
		const seen = await visible(a);
		expect(seen).toEqual(await visible(b));
		expect(seen.workouts[0]?.sets.map(({ weight }) => weight).sort()).toEqual([80, 80, 99]);
		expect(await a.db.doneSets('bench')).toHaveLength(3);
	},
);

test('a phone whose clock is years off loses nothing and blocks nothing', async () => {
	const [ahead, behind] = [await signedIn(), await signedIn()];
	const now = Date.now();
	const year = 365 * 86_400_000;
	vi.useFakeTimers({ toFake: ['Date'] });
	const on = (phone: TestPhone) => vi.setSystemTime(now + (phone === ahead ? 10 : -30) * year);
	on(ahead);
	const w = await saveWorkout(ahead.db, 2);
	on(behind);
	await saveWorkout(behind.db, 2);
	vi.setSystemTime(now);
	await settle(ahead, behind);
	expect((await visible(behind)).workouts).toHaveLength(2);
	// The slow clock corrects what the fast one wrote, having seen it: the correction stays.
	const setId = w.sets[0]?.id ?? '';
	on(behind);
	await correct(behind, setId, 70);
	vi.setSystemTime(now);
	await settle(behind, ahead);
	expect((await ahead.db.get('sets', setId))?.weight).toBe(70);
	on(behind);
	await behind.db.save({}, { workouts: [w.id] });
	vi.setSystemTime(now);
	await settle(ahead, behind);
	expect((await visible(ahead)).workouts).toHaveLength(1);
	expect(await visible(ahead)).toEqual(await visible(behind));
});

test('a routine edited on one phone and moved on another keeps both', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const [push, pull] = [routine(), routine({ name: 'Pull A', order: 1 })];
	await a.db.save({ routines: [push, pull] });
	await settle(a, b);

	inHand.db = a.db;
	const editor = new RoutineEditor(push.id);
	await editor.load();
	expect(await editor.rename('Push B')).toBe('saved');
	inHand.db = b.db;
	await moveRoutine(push.id, 1);
	await settle(a, b);
	for (const phone of [a, b]) {
		expect((await phone.db.list('routines')).map(({ name }) => name)).toEqual(['Pull A', 'Push B']);
	}
});

test('two phones that move routines at the same time end up with the same order', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const all = ['A', 'B', 'C', 'D'].map((name, order) => routine({ name, order }));
	await a.db.save({ routines: all });
	await settle(a, b);
	inHand.db = a.db;
	await moveRoutine(all[0]?.id ?? '', 1);
	await moveRoutine(all[0]?.id ?? '', 1);
	inHand.db = b.db;
	await moveRoutine(all[3]?.id ?? '', -1);
	await settle(a, b);
	const names = async ({ db }: TestPhone) => (await db.list('routines')).map(({ name }) => name);
	const first = await names(a);
	expect(first.toSorted()).toEqual(['A', 'B', 'C', 'D']);
	expect(await names(b)).toEqual(first);
	// And it can still be changed from there.
	await moveRoutine(all[1]?.id ?? '', 1);
	await settle(b, a);
	expect(await names(a)).toEqual(await names(b));
});

test('a routine deleted on another phone while its screen is open is not brought back', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const push = routine();
	await a.db.save({ routines: [push] });
	await settle(a, b);
	inHand.db = b.db;
	const editor = new RoutineEditor(push.id);
	await editor.load();
	await a.db.save({}, { routines: [push.id] });
	await settle(a, b);
	expect(await editor.rename('Mine')).toBe('changed');
	expect(editor.status).toBe('missing');
	await settle(b, a);
	expect(await a.db.list('routines')).toEqual([]);
});

test('a workout under way stays on its phone, untouched, until it is finished', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const other = await saveWorkout(b.db, 2);
	await b.engine.run();
	const w = await saveWorkout(a.db, 2, { finishedAt: OPEN });
	const before = [await a.db.openWorkout(), await a.db.setsOf(w.id)];
	// A set marked done while the other phone's workouts arrive.
	const seen = await a.db.openWorkout();
	let marked: number | undefined;
	a.signal.send = async (path, init) => {
		const response = await server.fetchApi(path, init);
		marked ??= await a.db.save({ sets: [set(w.id, { order: 2 })] }, {}, seen);
		return response;
	};
	await settle(a, b);
	expect((await a.db.finishedWorkouts()).map(({ id }) => id)).toEqual([other.id]);
	expect(await b.db.get('workouts', w.id)).toBeUndefined();
	expect(await b.db.openWorkout()).toBeUndefined();
	expect(await a.db.openWorkout()).toEqual({ ...before[0], updatedAt: marked });
	expect(await a.db.setsOf(w.id)).toHaveLength(3);
	expect(await a.engine.status()).toMatchObject({ underWay: true, waiting: 0 });

	await a.db.save(
		{ workouts: [{ ...workout({ id: w.id }), finishedAt: 9000 }] },
		{},
		await a.db.openWorkout(),
	);
	expect(await a.engine.status()).toMatchObject({ underWay: false, waiting: 1 });
	await settle(a, b);
	expect(await b.db.setsOf(w.id)).toHaveLength(3);
});

test('what arrives never changes a workout under way, even one with the same id', async () => {
	const a = await signedIn();
	const w = await saveWorkout(a.db, 1, { finishedAt: OPEN });
	const before = [await a.db.openWorkout(), await a.db.setsOf(w.id)];
	const { token } = await server.signIn(await server.newCode(owner, ana));
	await server.sync(token, [
		workoutDocument(w.id, { updatedAt: 9e12, deleted: true, sets: [sharedSet('x')] }),
	]);
	await settle(a);
	expect([await a.db.openWorkout(), await a.db.setsOf(w.id)]).toEqual(before);
	// Finished later, both are there.
	await a.db.save({ workouts: [workout({ id: w.id, finishedAt: 9000 })] });
	await settle(a);
	const { documents } = await server.sync(token);
	const [document] = documents;
	expect(document?.kind === 'workouts' && document.data.sets).toHaveLength(2);
});

test('a discarded workout that never left the phone is not uploaded', async () => {
	const a = await signedIn();
	const w = await saveWorkout(a.db, 2, { finishedAt: OPEN });
	await a.db.save({}, { workouts: [w.id] });
	await settle(a);
	expect(await a.engine.status()).toMatchObject({ waiting: 0, underWay: false });
	const { token } = await server.signIn(await server.newCode(owner, ana));
	expect((await server.sync(token)).documents).toEqual([]);
});

test('a screen that shows a past workout learns that it changed', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const w = await saveWorkout(a.db, 2);
	await settle(a, b);
	const [first, second] = w.sets.map(({ id }) => id);
	if (!first || !second) throw new Error('No sets');
	// The later change is on this phone, so the workout keeps its own time and only a set changes.
	const now = Date.now();
	vi.useFakeTimers({ toFake: ['Date'], now: now + 1000 });
	await correct(b, second, 92);
	vi.setSystemTime(now + 2000);
	await correct(a, first, 91);
	const shown = await a.db.get('workouts', w.id);
	await b.engine.run();
	await a.engine.run();
	expect((await a.db.get('sets', second))?.weight).toBe(92);
	const [row] = await a.db.setsOf(w.id);
	if (!row) throw new Error('No sets');
	await expect(a.db.save({ sets: [row] }, {}, shown)).rejects.toMatchObject({
		name: 'StaleError',
	});
	await settle(a, b);
	expect(await visible(a)).toEqual(await visible(b));
	expect((await a.engine.status()).waiting).toBe(0);
});

test('phones that agree have nothing more to say', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const w = await saveWorkout(a.db, 2);
	await settle(a, b);
	await correct(a, w.sets[0]?.id ?? '', 91);
	await correct(b, w.sets[1]?.id ?? '', 92);
	await settle(a, b);
	for (const phone of [a, b]) {
		phone.received.mockClear();
		phone.signal.requests.length = 0;
		expect(await phone.engine.run()).toBe('synced');
		expect(phone.signal.requests).toEqual(['/api/sync']);
		expect(phone.received).not.toHaveBeenCalled();
	}
});

test('one thing the server refuses does not hold back the rest, and stays on the phone', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const huge = routine({ name: 'x'.repeat(MAX_DOCUMENT_BYTES) });
	await a.db.save({ routines: [huge] });
	await saveWorkout(a.db);
	await settle(a, b);
	expect((await visible(b)).workouts).toHaveLength(1);
	expect(await a.engine.status()).toMatchObject({ waiting: 0, refused: 1 });
	expect(await a.db.get('routines', huge.id)).toMatchObject(huge);
	await a.db.save({ routines: [{ ...huge, name: 'Short' }] });
	await settle(a, b);
	expect(await a.engine.status()).toMatchObject({ waiting: 0, refused: 0 });
	expect((await visible(b)).routines).toMatchObject([{ name: 'Short' }]);
});

test('many large documents are sent in requests the server accepts', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const name = 'x'.repeat(MAX_DOCUMENT_BYTES * 0.9);
	await a.db.save({ routines: Array.from({ length: 12 }, () => routine({ name })) });
	await settle(a, b);
	expect((await visible(b)).routines).toHaveLength(12);
});

test('when the owner ends the session the phone keeps everything and can sign in again', async () => {
	const a = await signedIn();
	await saveWorkout(a.db);
	await a.engine.run();
	const people = (await (await server.call('GET', '/api/people', { token: owner })).json()) as {
		id: string;
		phones: { id: string }[];
	}[];
	const phone = people.find(({ id }) => id === ana)?.phones[0]?.id;
	await server.call('DELETE', `/api/phones/${phone}`, { token: owner });
	await saveWorkout(a.db);
	expect(await a.engine.run()).toBe('ended');
	expect(await a.engine.status()).toMatchObject({ account: null, ended: true, waiting: 1 });
	expect((await visible(a)).workouts).toHaveLength(2);
	// It stops asking.
	a.signal.requests.length = 0;
	expect(await a.engine.run()).toBe('signed-out');
	expect(a.signal.requests).toEqual([]);

	expect(await a.engine.signIn(await server.newCode(owner, ana), 'iPhone')).toBe('ok');
	expect(await a.engine.status()).toMatchObject({ ended: false });
	const b = await signedIn();
	await settle(a, b);
	expect((await visible(b)).workouts).toHaveLength(2);
});

test('signing out keeps the data, and another person can’t get it', async () => {
	const a = await signedIn();
	await saveWorkout(a.db);
	await a.engine.run();
	await saveWorkout(a.db);
	await a.engine.signOut();
	expect(await a.engine.status()).toMatchObject({
		account: null,
		ended: false,
		wasSignedIn: true,
		waiting: 1,
	});
	expect(await a.engine.run()).toBe('signed-out');
	expect((await visible(a)).workouts).toHaveLength(2);

	const bia = await server.invite(owner, 'Bia');
	expect(await a.engine.signIn(bia.code, 'iPhone')).toBe('other-account');
	expect(await a.engine.run()).toBe('signed-out');
	const { token } = await server.signIn(bia.code);
	expect((await server.sync(token)).documents).toEqual([]);
	expect(await a.engine.signIn(await server.newCode(owner, ana), 'iPhone')).toBe('ok');
	await settle(a);
	expect((await a.engine.status()).waiting).toBe(0);
});

test('signing out works with no signal', async () => {
	const a = await signedIn();
	a.signal.send = noSignal;
	await a.engine.signOut();
	expect(await a.engine.status()).toMatchObject({ account: null });
});

test('signing out never waits for the server', async () => {
	const phone = await signedIn();
	phone.signal.send = () => new Promise(() => {});
	await phone.engine.signOut();
	expect(phone.signal.requests.at(-1)).toBe('/api/session');
	expect((await phone.engine.status()).account).toBeNull();
});

test('without an account nothing is ever sent', async () => {
	const phone = await newPhone();
	await saveWorkout(phone.db);
	expect(await phone.engine.run()).toBe('signed-out');
	expect(phone.signal.requests).toEqual([]);
	expect(await phone.engine.status()).toMatchObject({ account: null, ended: false, waiting: 1 });
});

test('a sign-in whose answer is lost can be tried again with the same code, even after closing the app', async () => {
	const phone = await newPhone();
	const code = await server.newCode(owner, ana);
	phone.signal.send = answerLost;
	expect(await phone.engine.signIn(code, 'iPhone')).toBe('offline');
	expect(await phone.engine.status()).toMatchObject({ account: null });
	const reopened = createEngine(phone.db, { send: server.fetchApi });
	expect(await reopened.signIn(code, 'iPhone')).toBe('ok');
	expect(await reopened.run()).toBe('synced');
});

test('a new code works after a sign-in whose answer was lost, and the first one still does', async () => {
	const [one, other] = [await newPhone(), await newPhone()];
	const [first, second] = [
		await server.newCode(owner, ana),
		(await server.invite(owner, 'Bia')).code,
	];
	one.signal.send = answerLost;
	expect(await one.engine.signIn(first, 'iPhone')).toBe('offline');
	one.signal.send = server.fetchApi;
	expect(await one.engine.signIn('0000-0000-0000-0000', 'iPhone')).toBe('code');
	expect(await one.engine.signIn(first.toLowerCase().replaceAll('-', ' '), 'iPhone')).toBe('ok');

	// Nobody kept the first code, so the owner made another.
	other.signal.send = answerLost;
	expect(await other.engine.signIn(second, 'iPhone')).toBe('offline');
	other.signal.send = server.fetchApi;
	expect(await other.engine.signIn(await server.newCode(owner, ana), 'iPhone')).toBe('ok');
});

test('a code typed again with O for 0 is the same code', async () => {
	const phone = await newPhone();
	let code = '';
	while (!/[01]/.test(code)) code = await server.newCode(owner, ana);
	phone.signal.send = answerLost;
	expect(await phone.engine.signIn(code.replaceAll('0', 'o').replaceAll('1', 'l'), 'x')).toBe(
		'offline',
	);
	phone.signal.send = server.fetchApi;
	expect(await phone.engine.signIn(code, 'x')).toBe('ok');
});

test('a code pasted with the full stop that ended the message works', async () => {
	const phone = await newPhone();
	expect(await phone.engine.signIn(`“${await server.newCode(owner, ana)}”.`, 'x')).toBe('ok');
});

test('says why a sign-in did not work', async () => {
	const phone = await newPhone();
	expect(await phone.engine.signIn('0000-0000-0000-0000', 'iPhone')).toBe('code');
	const answer = (status: number, error?: string) => async () =>
		new Response(error ? JSON.stringify({ error }) : 'oops', { status });
	phone.signal.send = answer(429, 'too-many');
	expect(await phone.engine.signIn('x', 'iPhone')).toBe('too-many');
	phone.signal.send = answer(400, 'invalid');
	expect(await phone.engine.signIn('x', 'iPhone')).toBe('code');
	for (const status of [500, 503, 404, 200]) {
		phone.signal.send = answer(status);
		expect(await phone.engine.signIn('x', 'iPhone'), String(status)).toBe('failed');
	}
	expect(await phone.engine.status()).toMatchObject({ account: null });
});

// Such as the login page of the gym's Wi-Fi, which answers everything with 200 or a redirect.
test('an answer that is not from the server changes nothing', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	await saveWorkout(b.db);
	await b.engine.run();
	await saveWorkout(a.db);
	const before = await visible(a);
	for (const answer of [
		() => new Response('<html>Welcome to the gym</html>', { status: 200 }),
		() => new Response('{}', { status: 200 }),
		() => new Response('null', { status: 200 }),
		() => new Response('{"results":[],"documents":[],"cursor":5,"more":false}', { status: 200 }),
		() => new Response('<html>Sign in</html>', { status: 401 }),
		() => new Response('', { status: 500 }),
	]) {
		a.signal.send = async () => answer();
		expect(await a.engine.run()).toBe('failed');
		expect(await a.engine.status()).toMatchObject({ account: { userId: ana }, waiting: 1 });
	}
	expect(await visible(a)).toEqual(before);
	a.signal.send = server.fetchApi;
	await settle(a, b);
	expect((await visible(a)).workouts).toHaveLength(2);
	expect((await visible(b)).workouts).toHaveLength(2);
});

test('every request gives up after 30 seconds at most', async () => {
	const timeout = vi.spyOn(AbortSignal, 'timeout');
	const a = await signedIn();
	const signals: unknown[] = [];
	a.signal.send = (path, init) => {
		signals.push(init?.signal);
		return server.fetchApi(path, init);
	};
	await a.engine.run();
	expect(signals.length).toBeGreaterThan(0);
	for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
	for (const [ms] of timeout.mock.calls) expect(ms).toBeLessThanOrEqual(30_000);
	timeout.mockRestore();
	a.signal.send = () => Promise.reject(new DOMException('Too slow', 'TimeoutError'));
	expect(await a.engine.run()).toBe('offline');
});

test('an open routine that lost to another edit with the same time is not written over', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const reps = (weight: number) => ({ kind: 'weight' as const, weight, reps: 8, seconds: null });
	const push = routine({ exercises: [{ exerciseId: 'bench', sets: [80, 81, 82].map(reps) }] });
	// Saved with a clock ahead, so the next edit on any phone gets the same time.
	const now = Date.now();
	vi.useFakeTimers({ toFake: ['Date'], now: now + 600_000 });
	await a.db.save({ routines: [push] });
	await settle(a, b);
	vi.setSystemTime(now);
	const open = [];
	for (const phone of [a, b]) {
		inHand.db = phone.db;
		const editor = new RoutineEditor(push.id);
		await editor.load();
		open.push({ phone, editor });
	}
	for (const { phone, editor } of open) {
		inHand.db = phone.db;
		const edit =
			phone === a
				? editor.removeSet('bench', 0)
				: editor.setNumbers('bench', 2, { weight: 99, reps: 8, seconds: null });
		expect(await edit).toBe('saved');
	}
	await settle(a, b);
	let lost = 0;
	for (const { phone, editor } of open) {
		const stored = await phone.db.get('routines', push.id);
		if (JSON.stringify(stored?.exercises) === JSON.stringify(editor.routine?.exercises)) continue;
		lost++;
		inHand.db = phone.db;
		expect(await editor.removeSet('bench', 0)).toBe('changed');
		expect((await phone.db.get('routines', push.id))?.exercises).toEqual(stored?.exercises);
	}
	expect(lost).toBe(1);
	await settle(a, b);
	expect(await visible(a)).toEqual(await visible(b));
	for (const phone of [a, b]) expect((await phone.engine.status()).waiting).toBe(0);
});

// Saved with a clock ahead, every phone's next change gets the same time. Another phone that sees
// two such changes must not make the old one look newer than what this phone did next.
test.each([
	[95, 70, 90],
	[70, 95, 90],
	[90, 70, 95],
])(
	'a routine set to %i, then %i elsewhere, then %i here: the last one stays',
	async (one, two, three) => {
		const [a, b] = [await signedIn(), await signedIn()];
		const numbers = (weight: number) => ({ weight, reps: 8, seconds: null });
		const sets = [{ kind: 'weight' as const, ...numbers(80) }];
		const push = routine({ exercises: [{ exerciseId: 'bench', sets }] });
		const now = Date.now();
		vi.useFakeTimers({ toFake: ['Date'], now: now + 600_000 });
		await a.db.save({ routines: [push] });
		await settle(a, b);
		vi.setSystemTime(now);
		const set = async (phone: TestPhone, editor: RoutineEditor, weight: number) => {
			inHand.db = phone.db;
			if (editor.status !== 'ready') await editor.load();
			expect(await editor.setNumbers('bench', 0, numbers(weight))).toBe('saved');
		};
		const [onA, onB] = [new RoutineEditor(push.id), new RoutineEditor(push.id)];
		await set(a, onA, one);
		await set(b, onB, two);
		await a.engine.run();
		await b.engine.run();
		await set(a, onA, three);
		await settle(a, b);
		for (const { db } of [a, b]) {
			expect((await db.get('routines', push.id))?.exercises[0]?.sets[0]?.weight).toBe(three);
		}
	},
);

test('a workout deleted by mistake and brought back stays, whatever another phone changed', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const now = Date.now();
	vi.useFakeTimers({ toFake: ['Date'], now: now + 600_000 });
	const w = await saveWorkout(a.db, 2);
	await settle(a, b);
	vi.setSystemTime(now);
	const { sets, ...row } = w;
	await a.db.save({}, { workouts: [w.id] });
	await correct(b, sets[0]?.id ?? '', 99);
	await a.engine.run();
	await b.engine.run();
	await a.db.save({ workouts: [row], sets });
	await settle(a, b);
	for (const { db } of [a, b]) expect(await db.setsOf(w.id)).toHaveLength(2);
	expect((await visible(a)).workouts).toHaveLength(1);
	expect(await visible(a)).toEqual(await visible(b));
});

test('deleting a routine saved before places had their own time is not a move', async () => {
	const a = await signedIn();
	const r = routine();
	await a.db.save({ routines: [r] });
	const old = await a.db.get('routines', r.id);
	if (!old) throw new Error('No routine');
	delete old.orderedAt;
	await a.db.transact(['routines'], 'readwrite', undefined, async (tx, done) => {
		await tx.objectStore('routines').put(old);
		await done;
	});
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1000 });
	await a.db.save({}, { routines: [r.id] });
	const kept = await a.db.transact(['routines'], 'readonly', undefined, (tx) =>
		tx.objectStore('routines').get(r.id),
	);
	expect(kept).toMatchObject({ orderedAt: old.updatedAt });
});

test.each<[string, () => Response]>([
	[
		'the request never arrives',
		() => {
			throw new DOMException('Too slow', 'TimeoutError');
		},
	],
	['the answer is cut', () => new Response('{"cursor":')],
	['the server gives up', () => new Response(null, { status: 503 })],
])('an upload too large to work, because %s, gets through in smaller parts', async (_, fail) => {
	const [a, b] = [await signedIn(), await signedIn()];
	const name = 'x'.repeat(20_000);
	await a.db.save({ routines: Array.from({ length: 12 }, () => routine({ name })) });
	const sizes: number[] = [];
	const upTo =
		(limit: number): Send =>
		async (path, init) => {
			const size = String(init?.body ?? '').length;
			sizes.push(size);
			if (size > limit) return fail();
			return server.fetchApi(path, init);
		};
	a.signal.send = upTo(50_000);
	for (let tries = 0; tries < 20 && (await a.engine.run()) !== 'synced'; tries++);
	expect((await a.engine.status()).waiting).toBe(0);
	expect(sizes.length).toBeLessThan(20);

	// With a good signal the uploads are large again.
	sizes.length = 0;
	a.signal.send = upTo(Number.POSITIVE_INFINITY);
	await a.db.save({ routines: Array.from({ length: 24 }, () => routine({ name })) });
	await a.engine.run();
	expect(Math.max(...sizes)).toBeGreaterThan(150_000);
	await settle(a, b);
	expect((await visible(b)).routines).toHaveLength(36);
});

test('two copies of the app that sync at once do no harm', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const copy = createEngine(a.db, { send: server.fetchApi });
	for (let i = 0; i < 5; i++) await saveWorkout(a.db);
	await saveWorkout(b.db);
	await b.engine.run();
	expect(await Promise.all([a.engine.run(), copy.run()])).toEqual(['synced', 'synced']);
	await settle(a, b);
	expect((await visible(a)).workouts).toHaveLength(6);
	expect(await visible(a)).toEqual(await visible(b));
});

test('a server restored to an earlier day gets everything again', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	await saveWorkout(a.db);
	await saveWorkout(a.db);
	await a.engine.run();
	await server.DB.prepare(`DELETE FROM records WHERE user_id = '${ana}'`).run();
	await server.DB.prepare(`UPDATE users SET rev = 0 WHERE id = '${ana}'`).run();
	await settle(a, b);
	expect((await visible(b)).workouts).toHaveLength(2);
});

test('a restored server that new uploads push past the old place still gets everything', async () => {
	const phone = await signedIn();
	for (let count = 0; count < 3; count++) await saveWorkout(phone.db);
	await phone.engine.run();
	await server.DB.prepare(`DELETE FROM records WHERE user_id = '${ana}' AND seq > 2`).run();
	await server.DB.prepare(`UPDATE users SET rev = 2 WHERE id = '${ana}'`).run();
	await saveWorkout(phone.db);
	await saveWorkout(phone.db);
	await settle(phone);
	const fresh = await signedIn();
	await settle(fresh);
	expect((await visible(fresh)).workouts).toHaveLength(5);
});

test('an arrival that can’t be saved, such as on a full phone, comes again', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	await saveWorkout(a.db);
	await a.engine.run();
	const put = IDBObjectStore.prototype.put;
	const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
		this: IDBObjectStore,
		...args
	) {
		if (this.name === 'sets') throw new DOMException('full', 'QuotaExceededError');
		return put.apply(this, args);
	});
	expect(await b.engine.run()).toBe('failed');
	full.mockRestore();
	expect((await visible(b)).workouts).toEqual([]);
	expect(await b.engine.run()).toBe('synced');
	expect(await visible(b)).toEqual(await visible(a));
});

// The seed keeps a failure repeatable.
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #62
test('three phones, bad clocks and a bad signal: they end up the same and no set is lost', async () => {
	let state = 11;
	const random = (below: number) => {
		state = (state * 48271) % 2147483647;
		return state % below;
	};
	const phones = [await signedIn(), await signedIn(), await signedIn()];
	const now = Date.now();
	vi.useFakeTimers({ toFake: ['Date'] });
	const clocks = [0, 400 * 86_400_000, -9000 * 86_400_000];
	const logged = new Set<string>();
	const removed = new Set<string>();

	for (let step = 0; step < 220; step++) {
		const index = random(3);
		const phone = phones[index];
		if (!phone) throw new Error('No phone');
		vi.setSystemTime(now + (clocks[index] ?? 0) + step * 1000);
		const workouts = await phone.db.finishedWorkouts();
		const w = workouts[random(Math.max(1, workouts.length))];
		const sets = w ? await phone.db.setsOf(w.id) : [];
		const row = sets[random(Math.max(1, sets.length))];
		const action = random(10);
		if (action < 2 || !w) {
			const made = await saveWorkout(phone.db, 1 + random(3));
			for (const { id } of made.sets) logged.add(id);
		} else if (action < 4) {
			const added = set(w.id, { order: sets.length });
			logged.add(added.id);
			await phone.db.save({ sets: [added] }, {}, w);
		} else if (action < 6 && row) {
			await phone.db.save({ sets: [{ ...row, weight: random(200) }] }, {}, w);
		} else if (action === 6 && row) {
			removed.add(row.id);
			await phone.db.save({}, { sets: [row.id] }, w);
		} else if (action === 7 && random(3) === 0) {
			for (const { id } of await phone.db.setsOf(w.id)) removed.add(id);
			// Sets another phone adds without having seen this may go with the workout.
			removed.add(w.id);
			await phone.db.save({}, { workouts: [w.id] }, w);
		} else {
			phone.signal.send = [server.fetchApi, server.fetchApi, noSignal, answerLost][
				random(4)
			] as Send;
			await phone.engine.run();
		}
	}
	for (const phone of phones) phone.signal.send = server.fetchApi;
	await settle(...phones);
	const [first, second, third] = await Promise.all(phones.map(visible));
	expect(second).toEqual(first);
	expect(third).toEqual(first);
	const kept = new Set(first?.workouts.flatMap(({ sets }) => sets.map(({ id }) => id)));
	const everySet = await Promise.all(
		[...logged].map(async (id) => ({ id, row: await rowOf(phones[0]?.db, id) })),
	);
	const lost = everySet.filter(
		({ id, row }) => !kept.has(id) && !removed.has(id) && !removed.has(row?.workoutId ?? ''),
	);
	expect(lost).toEqual([]);
	expect(kept.size).toBeGreaterThan(20);
	for (const { engine } of phones) expect((await engine.status()).waiting).toBe(0);
}, 60_000);

test.each([16, 22, 26, 31])(
	'screens left open on three phones: what replaced a value never loses to it (%i)',
	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #62
	async (seed) => {
		let state = seed;
		const random = (below: number) => {
			state = (state * 48271) % 2147483647;
			return state % below;
		};
		const phones = [await signedIn(), await signedIn(), await signedIn()];
		const [first] = phones;
		if (!first) throw new Error('No phone');
		const now = Date.now();
		// Saved with a clock ahead, so changes on different phones often get the same time.
		vi.useFakeTimers({ toFake: ['Date'], now: now + 600_000 });
		const w = await saveWorkout(first.db, 1);
		const setId = w.sets[0]?.id ?? '';
		const numbers = (weight: number) => ({ weight, reps: 8, seconds: null });
		const sets = [{ kind: 'weight' as const, ...numbers(80) }];
		const push = routine({ exercises: [{ exerciseId: 'bench', sets }] });
		await first.db.save({ routines: [push] });
		await settle(...phones);
		vi.setSystemTime(now);

		const open = phones.map((phone) => ({
			phone,
			past: new PastWorkout(w.id),
			editor: new RoutineEditor(push.id),
		}));
		for (const { phone, past, editor } of open) {
			inHand.db = phone.db;
			await past.load();
			await editor.load();
		}
		const stored = async ({ db }: TestPhone) => ({
			set: (await db.get('sets', setId))?.weight,
			routine: (await db.get('routines', push.id))?.exercises[0]?.sets[0]?.weight,
		});
		// Weights are never used twice, so each is one change.
		const free = Array.from({ length: 300 }, (_, i) => i + 100);
		const replaced = { set: new Set<unknown>(), routine: new Set<unknown>() };
		for (let step = 0; step < 60; step++) {
			const one = open[random(3)];
			if (!one) throw new Error('No phone');
			const { phone, past, editor } = one;
			inHand.db = phone.db;
			const kind = (['set', 'routine', 'sync', 'sync'] as const)[random(4)];
			if (kind === 'set' || kind === 'routine') {
				const before = (await stored(phone))[kind];
				const [weight = 0] = free.splice(random(free.length), 1);
				const saved =
					kind === 'set'
						? await past.correct(setId, numbers(weight))
						: await editor.setNumbers('bench', 0, numbers(weight));
				if (saved === 'saved') replaced[kind].add(before);
				else expect((await stored(phone))[kind]).toBe(before);
			} else {
				phone.signal.send = [server.fetchApi, server.fetchApi, answerLost][random(3)] as Send;
				await phone.engine.run();
			}
		}
		for (const phone of phones) phone.signal.send = server.fetchApi;
		await settle(...phones);
		const last = await stored(first);
		for (const phone of phones) expect(await stored(phone)).toEqual(last);
		expect(replaced.set).not.toContain(last.set);
		expect(replaced.routine).not.toContain(last.routine);
		expect(replaced.routine.size).toBeGreaterThan(2);
	},
);

/** A set as the phone has it, removed or not. */
async function rowOf(db: Database | undefined, id: string): Promise<WorkoutSet | undefined> {
	return db?.transact(
		['sets'],
		'readonly',
		undefined,
		async (tx) => (await tx.objectStore('sets').get(id)) as WorkoutSet | undefined,
	);
}

const bench = (weight: number) => ({
	exerciseId: 'bench',
	sets: [{ kind: 'weight' as const, weight, reps: 8, seconds: null }],
});

/** Changes the routine on the server the way an agent will. */
async function agentChanges(id: string, name: string, now = Date.now()) {
	const { token } = await server.signIn(await server.newCode(owner, ana));
	const { documents } = await server.sync(token);
	const before = documents.find((one) => one.data.id === id);
	const edit: AgentEdit = { agent: 'Claude', name, exercises: [bench(100)] };
	const data =
		before?.kind === 'routines'
			? changeByAgent(before.data, edit, now)
			: routineByAgent({ id, order: 0 }, edit, now);
	const { results } = await server.sync(token, [{ kind: 'routines', data }]);
	expect(results).toEqual([{ kind: 'routines', id }]);
	return data.updatedAt;
}

async function opened({ db }: TestPhone, id: string) {
	inHand.db = db;
	const editor = new RoutineEditor(id);
	await editor.load();
	return editor;
}

const names = async ({ db }: TestPhone) => (await db.list('routines')).map(({ name }) => name);

test('after three agent changes one undo with no signal gives back the person’s version everywhere', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const push = routine({ exercises: [bench(80), { ...bench(20), exerciseId: 'dips' }] });
	await a.db.save({ routines: [push] });
	await settle(a, b);
	// The phone's clock is behind the agent's changes.
	for (const name of ['One', 'Two', 'Three'])
		await agentChanges(push.id, name, Date.now() + 60_000);
	await settle(a, b);
	expect(await a.db.get('routines', push.id)).toMatchObject({
		name: 'Three',
		agent: { name: 'Claude' },
	});

	a.signal.send = noSignal;
	const editor = await opened(a, push.id);
	expect(await editor.undoAgent()).toBe('saved');
	expect(editor.routine).toMatchObject(push);
	expect(editor.routine && agentOf(editor.routine)).toBeUndefined();
	a.signal.send = server.fetchApi;
	await settle(a, b);
	for (const { db } of [a, b]) {
		const row = await db.get('routines', push.id);
		expect(row).toMatchObject(push);
		expect(row && agentOf(row)).toBeUndefined();
	}
	expect(await editor.undoAgent()).toBe('failed');
});

/** Asks the real server for one tool, as an agent does. */
async function useTool(token: string, name: string, args: unknown) {
	const response = await server.fetchApi('/mcp', {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}` },
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: { name, arguments: args },
		}),
	});
	const { result } = (await response.json()) as {
		result: { isError?: boolean; content: { text: string }[] };
	};
	expect(result.isError, result.content[0]?.text).toBeUndefined();
	return JSON.parse(result.content[0]?.text ?? '') as { id: string; updatedAt: string };
}

test('what an agent makes and changes is on the phone at its next sync, as the agent’s', async () => {
	const a = await signedIn();
	// Saved by a phone whose clock is a day ahead.
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 86_400_000 });
	const push = routine({ exercises: [bench(80)] });
	await a.db.save({ routines: [push] });
	await settle(a);
	vi.useRealTimers();

	const { token } = await server.connectAgent(ana, 'Claude', true);
	const { updatedAt } = await useTool(token, 'get_routine', { id: push.id });
	const sets = [{ weight: 90, reps: 5 }];
	const exercises = [{ exerciseId: 'Barbell_Squat', sets }];
	await useTool(token, 'update_routine', { id: push.id, basedOn: updatedAt, exercises });
	const made = await useTool(token, 'create_routine', { name: 'Legs', exercises });
	await settle(a);

	const saved = [{ kind: 'weight', weight: 90, reps: 5, seconds: null }];
	for (const id of [push.id, made.id]) {
		const row = await a.db.get('routines', id);
		expect(row?.exercises).toEqual([{ exerciseId: 'Barbell_Squat', sets: saved }]);
		expect(row && agentOf(row)?.name).toBe('Claude');
	}
	expect(await names(a)).toEqual([push.name, 'Legs']);
	for (const id of [push.id, made.id]) {
		expect(await (await opened(a, id)).undoAgent()).toBe('saved');
	}
	expect(await names(a)).toEqual([push.name]);
	expect(await a.db.get('routines', push.id)).toMatchObject(push);
});

test('undoing a routine the agent made removes it from every phone', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const id = newId();
	await agentChanges(id, 'Legs');
	await agentChanges(id, 'Legs B');
	await settle(a, b);
	expect(await names(b)).toEqual(['Legs B']);
	const editor = await opened(a, id);
	expect(await editor.undoAgent()).toBe('saved');
	expect(editor.status).toBe('deleted');
	await settle(a, b);
	expect([await names(a), await names(b)]).toEqual([[], []]);
});

test('an edit made with no signal is what undo gives back when an agent changed the routine later', async () => {
	const [a, b] = [await signedIn(), await signedIn()];
	const push = routine({ exercises: [bench(80)] });
	await a.db.save({ routines: [push] });
	await settle(a, b);
	expect(await (await opened(a, push.id)).rename('With no signal')).toBe('saved');
	await agentChanges(push.id, 'Agent', Date.now() + 1000);
	await settle(b, a);
	expect([await names(a), await names(b)]).toEqual([['Agent'], ['Agent']]);
	expect(await (await opened(b, push.id)).undoAgent()).toBe('saved');
	await settle(b, a);
	expect([await names(a), await names(b)]).toEqual([['With no signal'], ['With no signal']]);
});

test('moving keeps the undo; editing or removing makes it the person’s version', async () => {
	const a = await signedIn();
	const [push, pull] = [routine(), routine({ name: 'Pull A', order: 1 })];
	await a.db.save({ routines: [push, pull] });
	await settle(a);
	await agentChanges(push.id, 'Agent');
	await settle(a);
	inHand.db = a.db;
	await moveRoutine(push.id, 1);
	await settle(a);
	expect(await a.db.get('routines', push.id)).toMatchObject({
		order: 1,
		agent: { mine: { name: 'Push A' } },
	});
	expect(await (await opened(a, push.id)).addSet('bench')).toBe('saved');
	expect((await a.db.get('routines', push.id))?.agent).toBeUndefined();

	await agentChanges(pull.id, 'Agent');
	await settle(a);
	await a.db.save({}, { routines: [pull.id] });
	await settle(a);
	expect(await names(a)).toEqual(['Agent']);
});

test('an agent’s change that arrives while the routine is open is not written over', async () => {
	const a = await signedIn();
	const push = routine({ exercises: [bench(80)] });
	await a.db.save({ routines: [push] });
	await settle(a);
	const editor = await opened(a, push.id);
	await agentChanges(push.id, 'Agent');
	await settle(a);
	expect(editor.routine?.name).toBe('Push A');
	expect(await editor.rename('Mine')).toBe('changed');
	expect(editor.routine).toMatchObject({ name: 'Agent', agent: { mine: { name: 'Push A' } } });
	expect(await names(a)).toEqual(['Agent']);
});

/** Leaves the phone as the app from before undo would: without `agent`, and never having asked. */
async function asOlderApp({ db }: TestPhone) {
	await db.transact(['routines', 'meta'], 'readwrite', undefined, async (tx, done) => {
		const store = tx.objectStore('routines');
		for (const { agent: _, ...row } of (await store.getAll()) as Routine[]) await store.put(row);
		await tx.objectStore('meta').delete('undoAsked');
		await done;
	});
}

test('a phone with the older app loses no routine and no undo, and gets the undo when updated', async () => {
	const [old, b] = [await signedIn(), await signedIn()];
	const [push, pull] = [routine(), routine({ name: 'Pull A', order: 1 })];
	await old.db.save({ routines: [push, pull] });
	await settle(old, b);
	await agentChanges(push.id, 'One');
	await settle(old, b);
	await asOlderApp(old);
	await agentChanges(push.id, 'Two');
	inHand.db = old.db;
	// Sends back the first change, as if it were the person's.
	await moveRoutine(push.id, 1);
	await settle(old, b);
	expect([await names(old), await names(b)]).toEqual([
		['Pull A', 'Two'],
		['Pull A', 'Two'],
	]);
	expect((await b.db.get('routines', push.id))?.agent?.mine.name).toBe('Push A');

	await asOlderApp(old);
	const updated = createEngine(old.db, { send: old.send });
	expect(await updated.run()).toBe('synced');
	expect((await old.db.get('routines', push.id))?.agent?.mine.name).toBe('Push A');
	expect((await old.engine.status()).waiting).toBe(0);
});

test.each([0, 300_000])(
	'an edit made with no signal before an undo elsewhere comes back (clock %i ms ahead)',
	async (ahead) => {
		const [a, b] = [await signedIn(), await signedIn()];
		const push = routine({ exercises: [bench(80)] });
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ahead });
		await a.db.save({ routines: [push] });
		vi.useRealTimers();
		await settle(a, b);
		expect(await (await opened(a, push.id)).rename('With no signal')).toBe('saved');
		await agentChanges(push.id, 'Agent', Date.now() + 10);
		await settle(b);
		expect(await (await opened(b, push.id)).undoAgent()).toBe('saved');
		await settle(b);
		expect(await names(b)).toEqual(['Push A']);
		await settle(a, b);
		expect([await names(a), await names(b)]).toEqual([['With no signal'], ['With no signal']]);
	},
);
