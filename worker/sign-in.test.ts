import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Account, NewCode, Person } from '../src/lib/sync/protocol';
import { workoutDocument } from '../src/lib/sync/test/documents';
import { ownerCode } from './codes';
import { newToken, type Server, startServer } from './test/server';

const MINUTE = 60_000;
const DAY = 86_400_000;

let server: Server;
let owner: Awaited<ReturnType<Server['owner']>>;

beforeAll(async () => {
	server = await startServer();
}, 30_000);
beforeEach(async () => {
	owner = await server.owner();
});
afterEach(() => {
	vi.useRealTimers();
});
afterAll(() => server?.stop());

let addresses = 0;
const freshAddress = () => `198.51.${addresses >> 8}.${addresses++ & 255}`;

const signIn = (code: string, more: object = {}, address = freshAddress()) =>
	server.call('POST', '/api/sign-in', {
		body: { code, token: newToken(), phone: 'iPhone', ...more },
		address,
	});

const error = async (response: Response) => ((await response.json()) as { error: string }).error;

const people = async (token = owner.token) => {
	const response = await server.call('GET', '/api/people', { token });
	expect(response.status).toBe(200);
	return (await response.json()) as Person[];
};
const personOf = async (id: string) => (await people()).find((person) => person.id === id);

function at(time: number): void {
	vi.useFakeTimers({ toFake: ['Date'], now: time });
}

/** Everything the database holds, as text. */
async function wholeDatabase(): Promise<string> {
	const { results } = await server.DB.prepare(
		"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'",
	).all<{ name: string }>();
	const tables = await Promise.all(
		results.map(({ name }) => server.DB.prepare(`SELECT * FROM "${name}"`).all()),
	);
	return JSON.stringify(tables.map((table) => table.results));
}

test('codes are long, random and easy to type', async () => {
	const codes = await Promise.all(Array.from({ length: 200 }, () => ownerCode()));
	expect(new Set(codes.map(({ code }) => code)).size).toBe(200);
	for (const { code } of codes) {
		// 16 characters of 32 are 80 bits.
		expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
	}
	const used = new Set(codes.flatMap(({ code }) => [...code.replaceAll('-', '')]));
	expect(used.size).toBe(32);
});

test('a code signs in the person it was made for', async () => {
	const { id, code } = await server.invite(owner.token, 'Ana');
	const response = await signIn(code);
	expect(response.status).toBe(200);
	expect(response.headers.get('Cache-Control')).toBe('no-store');
	expect(await response.json()).toEqual({ userId: id, name: 'Ana', isOwner: false });
	expect(owner).toMatchObject({ isOwner: true });
});

test('a code can be typed carelessly', async () => {
	for (const change of [
		(code: string) => code.toLowerCase(),
		(code: string) => code.replaceAll('-', ''),
		(code: string) => ` ${code.replaceAll('-', ' ')}\n`,
		(code: string) => code.replaceAll('0', 'o').replaceAll('1', 'l'),
	]) {
		const { code } = await server.invite(owner.token);
		expect((await signIn(change(code))).status).toBe(200);
	}
});

test('a code works once', async () => {
	const { code } = await server.invite(owner.token);
	expect((await signIn(code)).status).toBe(200);
	const second = await signIn(code);
	expect(second.status).toBe(401);
	expect(await error(second)).toBe('code');
});

test('only one of several phones racing for a code gets in', async () => {
	const { id, code } = await server.invite(owner.token);
	const responses = await Promise.all(Array.from({ length: 8 }, () => signIn(code)));
	expect(responses.map(({ status }) => status).sort()).toEqual([200, ...Array(7).fill(401)]);
	expect((await personOf(id))?.phones).toHaveLength(1);
});

test('the same phone can ask again when the answer was lost', async () => {
	const { id, code } = await server.invite(owner.token);
	const token = newToken();
	const [first, second] = [await signIn(code, { token }), await signIn(code, { token })];
	expect(second.status).toBe(200);
	expect(await second.json()).toEqual(await first.json());
	expect((await personOf(id))?.phones).toHaveLength(1);
	// Not once that session was ended: the code is used.
	await server.call('DELETE', '/api/session', { token });
	expect((await signIn(code, { token })).status).toBe(401);
});

test('a code stops working after 7 days', async () => {
	const now = Date.now();
	const { code, expiresAt } = await server.invite(owner.token);
	expect(expiresAt).toBeGreaterThan(now + 7 * DAY - MINUTE);
	expect(expiresAt).toBeLessThan(now + 7 * DAY + MINUTE);
	at(expiresAt + 1);
	const response = await signIn(code);
	expect(response.status).toBe(401);
	expect(await error(response)).toBe('code');
	at(expiresAt - MINUTE);
	expect((await signIn(code)).status).toBe(200);
});

test('a new code for the same person cancels the unused one', async () => {
	const { id, code } = await server.invite(owner.token);
	const next = await server.newCode(owner.token, id);
	expect((await signIn(code)).status).toBe(401);
	expect((await signIn(next)).status).toBe(200);
});

test('a second code for the same person opens the same account', async () => {
	const { id, code } = await server.invite(owner.token);
	await server.signIn(code);
	const second = await server.signIn(await server.newCode(owner.token, id));
	expect(second.userId).toBe(id);
	expect((await personOf(id))?.phones).toHaveLength(2);
});

test('neither codes nor tokens are in the database, only their hashes', async () => {
	const { code } = await server.invite(owner.token);
	const { token } = await server.signIn(code);
	const { code: unused } = await server.invite(owner.token);
	const { code: ownersCode, statements } = await ownerCode();
	const everything = (await wholeDatabase()) + statements.join();
	expect(everything).toMatch(/[0-9a-f]{64}/);
	for (const secret of [code, unused, ownersCode, token, owner.token]) {
		expect(everything).not.toContain(secret);
		expect(everything).not.toContain(secret.replaceAll('-', ''));
	}
});

test('guessing is stopped after 10 tries from one address, and only there', async () => {
	const { code } = await server.invite(owner.token);
	const now = Date.now();
	at(now);
	const guesses = [];
	for (let i = 0; i < 10; i++)
		guesses.push((await signIn('0000-0000-0000-0000', {}, '1.2.3.4')).status);
	expect(guesses).toEqual(Array(10).fill(401));
	const blocked = await signIn(code, {}, '1.2.3.4');
	expect(blocked.status).toBe(429);
	expect(await error(blocked)).toBe('too-many');
	expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
	// The code was not used up, and works from there again later.
	at(now + 15 * MINUTE + 1);
	expect((await signIn(code, {}, '1.2.3.4')).status).toBe(200);
	const { code: other } = await server.invite(owner.token);
	expect((await signIn(other, {}, '1.2.3.5')).status).toBe(200);
});

test('tries sent at the same time are all counted', async () => {
	const responses = await Promise.all(
		Array.from({ length: 25 }, () => signIn('0000-0000-0000-0000', {}, '5.6.7.8')),
	);
	const statuses = responses.map(({ status }) => status);
	expect(statuses.filter((status) => status === 401)).toHaveLength(10);
	expect(statuses.filter((status) => status === 429)).toHaveLength(15);
});

test('addresses of the same IPv6 network count together', async () => {
	for (let i = 0; i < 10; i++) await signIn('0000-0000-0000-0000', {}, `2001:db8:1:2::${i + 1}`);
	expect((await signIn('0000-0000-0000-0000', {}, '2001:db8:1:2:a:b:c:d')).status).toBe(429);
	expect((await signIn('0000-0000-0000-0000', {}, '2001:db8:1:3::1')).status).toBe(401);
});

test('a phone with the data of one person refuses the code of another, without using it', async () => {
	const { code } = await server.invite(owner.token);
	const refused = await signIn(code, { userId: owner.userId });
	expect(refused.status).toBe(409);
	expect(await error(refused)).toBe('other-account');
	expect((await signIn(code)).status).toBe(200);
});

test('a sign-in that makes no sense is refused', async () => {
	const { code } = await server.invite(owner.token);
	for (const body of [
		'',
		'{',
		'null',
		'[]',
		{},
		{ code },
		{ code, token: 'short', phone: 'iPhone' },
		{ code, token: 'x'.repeat(5000), phone: 'iPhone' },
		{ code: 5, token: newToken(), phone: 'iPhone' },
		{ code, token: newToken(), phone: 'x'.repeat(5000) },
		{ code, token: newToken(), phone: 'iPhone', userId: 5 },
	]) {
		const response = await server.call('POST', '/api/sign-in', { body, address: freshAddress() });
		expect(response.status, JSON.stringify(body)).toBe(400);
	}
	expect((await signIn(code)).status).toBe(200);
});

test('nothing works without a session', async () => {
	const { id } = await server.invite(owner.token);
	for (const [method, path] of [
		['POST', '/api/sync'],
		['DELETE', '/api/session'],
		['GET', '/api/people'],
		['POST', '/api/people'],
		['POST', `/api/people/${id}/codes`],
		['DELETE', `/api/phones/${id}`],
	] as const) {
		for (const token of [undefined, newToken(), 'x', '']) {
			const response = await server.call(method, path, {
				token,
				body: method === 'GET' ? undefined : {},
			});
			expect(response.status, `${method} ${path}`).toBe(401);
			expect(await error(response)).toBe('session');
		}
	}
});

test('only the owner can see people, make codes and end sessions', async () => {
	const { id, code } = await server.invite(owner.token);
	const ana = await server.signIn(code);
	const [phone] = (await personOf(id))?.phones ?? [];
	for (const [method, path] of [
		['GET', '/api/people'],
		['POST', '/api/people'],
		['POST', `/api/people/${id}/codes`],
		['DELETE', `/api/phones/${phone?.id}`],
	] as const) {
		const body = method === 'GET' ? undefined : { id: crypto.randomUUID(), name: 'Eve' };
		const response = await server.call(method, path, { token: ana.token, body });
		expect(response.status, `${method} ${path}`).toBe(403);
		expect(await error(response)).toBe('forbidden');
	}
	expect((await people()).some(({ name }) => name === 'Eve')).toBe(false);
	await server.sync(ana.token);
});

test('the owner sees each person with their phones, and nothing secret', async () => {
	const { id, code, expiresAt } = await server.invite(owner.token, 'Bia');
	expect(await personOf(id)).toEqual({
		id,
		name: 'Bia',
		isOwner: false,
		phones: [],
		codeExpiresAt: expiresAt,
	});
	await server.signIn(code, 'Android');
	const person = await personOf(id);
	expect(person).toMatchObject({ codeExpiresAt: null, phones: [{ phone: 'Android' }] });
	expect(Object.keys(person?.phones[0] ?? {}).sort()).toEqual([
		'createdAt',
		'current',
		'id',
		'lastSeenAt',
		'phone',
	]);
	const mine = await personOf(owner.userId);
	expect(mine?.isOwner).toBe(true);
	expect(mine?.phones.filter(({ current }) => current)).toHaveLength(1);
});

test('the owner ends a session, and that phone is out at once', async () => {
	const { id, code } = await server.invite(owner.token);
	const first = await server.signIn(code);
	const second = await server.signIn(await server.newCode(owner.token, id));
	await server.sync(first.token, [workoutDocument('w')]);
	const phone = (await personOf(id))?.phones.at(0);
	const ended = await server.call('DELETE', `/api/phones/${phone?.id}`, { token: owner.token });
	expect(ended.status).toBe(204);
	const statuses = await Promise.all(
		[first, second].map(
			async ({ token }) =>
				(await server.call('POST', '/api/sync', { token, body: { cursor: 0, documents: [] } }))
					.status,
		),
	);
	expect(statuses.sort()).toEqual([200, 401]);
	// What the phone uploaded stays.
	const left = await server.signIn(await server.newCode(owner.token, id));
	expect((await server.sync(left.token)).documents).toHaveLength(1);
	// Again, or for one that was never there, changes nothing.
	const again = await server.call('DELETE', `/api/phones/${phone?.id}`, { token: owner.token });
	expect(again.status).toBe(204);
});

test('signing out ends only this session', async () => {
	const { id, code } = await server.invite(owner.token);
	const first = await server.signIn(code);
	const second = await server.signIn(await server.newCode(owner.token, id));
	expect((await server.call('DELETE', '/api/session', { token: first.token })).status).toBe(204);
	await expect(server.sync(first.token)).rejects.toThrow('401');
	await server.sync(second.token);
});

test('making a person again, when the answer was lost, does not make two', async () => {
	const body = { id: crypto.randomUUID(), name: 'Caio' };
	const make = () => server.call('POST', '/api/people', { token: owner.token, body });
	await make();
	const again = await make();
	expect(again.status).toBe(200);
	expect((await people()).filter(({ name }) => name === 'Caio')).toHaveLength(1);
	const { code } = (await again.json()) as NewCode;
	expect((await signIn(code)).status).toBe(200);
});

test('a person needs a name, and a code needs a person', async () => {
	for (const body of [
		{ id: crypto.randomUUID(), name: '  ' },
		{ id: crypto.randomUUID(), name: 'x'.repeat(500) },
		{ id: 'x', name: 'Ana' },
		{ name: 'Ana' },
		'{',
	]) {
		const response = await server.call('POST', '/api/people', { token: owner.token, body });
		expect(response.status, JSON.stringify(body)).toBe(400);
	}
	const path = `/api/people/${crypto.randomUUID()}/codes`;
	expect((await server.call('POST', path, { token: owner.token })).status).toBe(404);
});

test('the owner gets back in with a new owner code, to the same account', async () => {
	await server.sync(owner.token, [workoutDocument('owners')]);
	const again = await server.owner();
	expect(again.userId).toBe(owner.userId);
	const { documents } = await server.sync(again.token);
	expect(documents.map(({ data }) => data.id)).toContain('owners');
	expect((await people(again.token)).filter(({ isOwner }) => isOwner)).toHaveLength(1);
});

test('says when a phone was last seen', async () => {
	const { id, code } = await server.invite(owner.token);
	const ana: Account & { token: string } = await server.signIn(code);
	const later = Date.now() + 2 * DAY;
	at(later);
	await server.sync(ana.token);
	expect((await personOf(id))?.phones[0]?.lastSeenAt).toBeGreaterThan(later - DAY);
});
