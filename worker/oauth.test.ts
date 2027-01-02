import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Person } from '../src/lib/sync/protocol';
import { routineDocument } from '../src/lib/sync/test/documents';
import { countAttemptPair } from './accounts';
import {
	appApi,
	browse,
	CHATGPT,
	CLAUDE,
	CLAUDE_CODE,
	connect,
	exchange,
	mcp,
	numberOn,
	ORIGIN,
	openPage,
	RESOURCE,
	renew,
	type Tokens,
	token,
} from './test/oauth';
import { newToken, type Server, startServer } from './test/server';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let server: Server;
let owner: string;
let phone: string;

const person = async (name = 'Ana') =>
	(await server.signIn((await server.invite(owner, name)).code)).token;

beforeAll(async () => {
	server = await startServer();
	owner = (await server.owner()).token;
}, 30_000);
beforeEach(async () => {
	phone = await person();
	// The limit for everybody together is tested by itself.
	await server.DB.prepare('DELETE FROM attempts').run();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	server.env.DB = server.DB;
	vi.useRealTimers();
	vi.restoreAllMocks();
});
afterAll(() => server?.stop());

function at(time: number): void {
	vi.useFakeTimers({ toFake: ['Date'], now: time });
}
const later = (ms: number) => at(Date.now() + ms);
/** So that no new 15 minutes begin in the middle of a test. */
const atWindowStart = () => at(Math.ceil(Date.now() / (15 * MINUTE)) * 15 * MINUTE);

const get = (path: string) => server.app.request(`${ORIGIN}${path}`, {}, server.env);
const tokens = async (response: Response) => {
	expect(response.status).toBe(200);
	return (await response.json()) as Tokens;
};
const refused = async (response: Response, error: string) => {
	expect(response.status).toBe(400);
	expect(response.headers.get('Cache-Control')).toBe('no-store');
	expect(((await response.json()) as { error: string }).error).toBe(error);
};
const count = async (table: string) =>
	(await server.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n;

/** Approved and collected, but not exchanged. */
async function collected(app = CLAUDE) {
	const browser = await openPage(server, app);
	await appApi(server, phone).approve(browser.number);
	const location = await browser.location();
	return { browser, location, code: location.searchParams.get('code') ?? '' };
}

test('an agent goes from its first 401 to a tool call', async () => {
	await server.sync(phone, [routineDocument('push', { name: 'Push day' })]);

	const first = await mcp(server, null);
	expect(first.status).toBe(401);
	const metadataUrl = /resource_metadata="([^"]+)"/.exec(
		first.headers.get('WWW-Authenticate') ?? '',
	)?.[1];
	expect(metadataUrl).toBe(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
	const resource = await get(new URL(metadataUrl ?? '').pathname);
	expect(await resource.json()).toEqual({
		resource: RESOURCE,
		authorization_servers: [ORIGIN],
		bearer_methods_supported: ['header'],
	});

	const metadata = await get('/.well-known/oauth-authorization-server');
	expect(await metadata.json()).toEqual({
		issuer: ORIGIN,
		authorization_endpoint: `${ORIGIN}/api/oauth/authorize`,
		token_endpoint: `${ORIGIN}/api/oauth/token`,
		response_types_supported: ['code'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none'],
		client_id_metadata_document_supported: true,
		authorization_response_iss_parameter_supported: true,
	});

	const browser = await openPage(server);
	expect(browser.response.status).toBe(200);
	expect(browser.html).toContain('Connect Claude to gymdrn');
	expect(browser.number).toMatch(/^\d{6}$/);
	expect(await browser.status()).toEqual({ state: 'waiting' });

	const app = appApi(server, phone);
	const { number } = browser;
	const looked = await app.look(`${number.slice(0, 3)} ${number.slice(3)}`);
	const request = (await looked.json()) as { id: string; app: string; expiresAt: number };
	expect(request).toEqual({
		id: expect.any(String),
		app: 'Claude',
		expiresAt: expect.any(Number),
	});
	expect(Math.abs(request.expiresAt - Date.now() - 5 * MINUTE)).toBeLessThan(MINUTE / 2);
	expect(await browser.status(), 'looking is not approving').toEqual({ state: 'waiting' });
	expect((await app.answer(request.id, 'approve')).status).toBe(204);
	expect((await app.answer(request.id, 'approve')).status, 'a lost answer').toBe(204);

	const location = await browser.location();
	expect(location.origin + location.pathname).toBe(CLAUDE.redirect_uri);
	expect(Object.fromEntries(location.searchParams)).toEqual({
		code: expect.stringMatching(/^[\w-]{43}$/),
		state: 'st&te=1',
		iss: ORIGIN,
	});

	const response = await exchange(server, browser, location.searchParams.get('code') ?? '');
	expect(response.headers.get('Cache-Control')).toBe('no-store');
	expect((await app.answer(request.id, 'approve')).status, 'an answer lost for longer').toBe(204);
	expect(await browser.status(), 'and it brings no other code').toEqual({ state: 'expired' });
	const got = await tokens(response);
	expect(got).toEqual({
		access_token: expect.stringMatching(/^[\w-]{43}$/),
		token_type: 'Bearer',
		expires_in: 3600,
		refresh_token: expect.stringMatching(/^[\w-]{43}$/),
	});

	const called = await mcp(server, got.access_token, 'tools/call', { name: 'list_routines' });
	expect(called.status).toBe(200);
	expect(await called.text()).toContain('Push day');
	expect(await app.list()).toEqual([
		{
			id: expect.any(String),
			name: 'Claude',
			createdAt: expect.any(Number),
			lastSeenAt: expect.any(Number),
			canWrite: false,
			requestId: request.id,
		},
	]);
});

test('saying no wins over an approval whose answer was lost', async () => {
	const app = appApi(server, phone);
	const approved = async () => {
		const browser = await openPage(server);
		const { id } = (await (await app.look(browser.number)).json()) as { id: string };
		expect((await app.answer(id, 'approve')).status).toBe(204);
		return { id, browser };
	};

	const early = await approved();
	const code = (await early.browser.location()).searchParams.get('code') ?? '';
	later(6 * MINUTE);
	expect((await app.answer(early.id, 'approve')).status, 'still approved').toBe(204);
	expect((await app.answer(early.id, 'refuse')).status).toBe(204);
	await refused(await exchange(server, early.browser, code), 'invalid_grant');
	expect((await app.answer(early.id, 'approve')).status, 'an approval that comes late').toBe(404);

	const kept = await connect(server, phone);
	const late = await approved();
	const collected = (await late.browser.location()).searchParams.get('code') ?? '';
	const got = await tokens(await exchange(server, late.browser, collected));
	const caio = appApi(server, await person('Caio'));
	expect((await caio.answer(late.id, 'refuse')).status).toBe(404);
	expect((await mcp(server, got.access_token)).status).toBe(200);
	expect((await app.answer(late.id, 'refuse')).status).toBe(204);
	expect((await app.answer(late.id, 'refuse')).status, 'a lost answer').toBe(204);
	expect((await mcp(server, got.access_token)).status).toBe(401);
	expect(await app.list(), 'the other agent stays').toHaveLength(1);
	expect((await mcp(server, kept.access_token)).status).toBe(200);
});

test('the metadata is only where it belongs', async () => {
	expect((await get('/.well-known/oauth-protected-resource')).status).toBe(200);
	for (const path of ['openid-configuration', 'oauth-protected-resource/other', 'x']) {
		expect((await get(`/.well-known/${path}`)).status, path).toBe(404);
	}
	expect((await mcp(server, newToken())).headers.get('WWW-Authenticate')).toContain(
		'error="invalid_token"',
	);
	expect((await mcp(server, null)).headers.get('WWW-Authenticate')).not.toContain('error');
});

test('the known apps get in, each by its name', async () => {
	for (const [app, name] of [
		[CLAUDE, 'Claude'],
		[CHATGPT, 'ChatGPT'],
		[CLAUDE_CODE, 'Claude Code'],
		[{ ...CLAUDE_CODE, redirect_uri: 'http://127.0.0.1:61000/callback' }, 'Claude Code'],
		[{ ...CLAUDE_CODE, redirect_uri: 'http://localhost/callback' }, 'Claude Code'],
	] as const) {
		const browser = await openPage(server, app);
		expect(browser.html, app.redirect_uri).toContain(`Connect ${name} to gymdrn`);
		await appApi(server, phone).approve(browser.number);
		expect((await browser.location()).href).toContain(app.redirect_uri);
	}
});

test('any other app is refused before a number, and never sent anywhere', async () => {
	const before = await count('agent_requests');
	const evil = 'https://evil.example/callback';
	const wrong: Record<string, string>[] = [
		{ ...CLAUDE, redirect_uri: evil },
		{ ...CLAUDE, redirect_uri: `${CLAUDE.redirect_uri}/` },
		{ ...CLAUDE, redirect_uri: `${CLAUDE.redirect_uri}?to=${evil}` },
		{ ...CLAUDE, redirect_uri: 'https://claude.ai.evil.example/api/mcp/auth_callback' },
		{ ...CLAUDE, redirect_uri: 'https://claude.ai@evil.example/api/mcp/auth_callback' },
		{ ...CLAUDE, redirect_uri: CLAUDE_CODE.redirect_uri },
		{ ...CLAUDE, redirect_uri: CHATGPT.redirect_uri },
		{ ...CLAUDE, client_id: 'https://claude.ai.evil.example/oauth/x' },
		{ ...CLAUDE, client_id: 'https://me@claude.ai/oauth/x' },
		{ ...CLAUDE, client_id: 'https://claude.ai:8443/oauth/x' },
		{ ...CLAUDE, client_id: 'http://claude.ai/oauth/x' },
		{ ...CLAUDE, client_id: 'claude' },
		{ ...CHATGPT, client_id: 'https://chatgpt.com/oauth/other.json' },
		{ ...CHATGPT, redirect_uri: 'https://chatgpt.com/other' },
		{ ...CLAUDE_CODE, redirect_uri: CLAUDE.redirect_uri },
		{ ...CLAUDE_CODE, redirect_uri: 'https://localhost:3118/callback' },
		{ ...CLAUDE_CODE, redirect_uri: 'http://localhost:3118/other' },
		{ ...CLAUDE_CODE, redirect_uri: 'http://localhost:3118/callback?x=1' },
		{ ...CLAUDE_CODE, redirect_uri: 'http://localhost:3118/callback#x' },
		{ ...CLAUDE_CODE, redirect_uri: 'http://evil@localhost:3118/callback' },
		{ ...CLAUDE_CODE, redirect_uri: 'http://localhost.evil.example/callback' },
		{ client_id: CLAUDE.client_id, redirect_uri: '' },
		{ client_id: '', redirect_uri: CLAUDE.redirect_uri },
	];
	for (const app of wrong) {
		const { response, html, number } = await openPage(server, app as typeof CLAUDE);
		expect(response.status, JSON.stringify(app)).toBe(400);
		expect(response.headers.get('Location')).toBeNull();
		expect(html).toContain('This app can’t connect');
		expect(html).not.toContain('evil');
		expect(number).toBe('');
	}
	const good = await openPage(server);
	const twice = await browse(server, `${good.query}&redirect_uri=${encodeURIComponent(evil)}`);
	expect(twice.response.status).toBe(400);
	expect(await count('agent_requests')).toBe((before ?? 0) + 1);
	expect(console.warn).toHaveBeenCalled();
});

test('any other mistake goes back to the app that made it', async () => {
	for (const [more, error] of [
		[{ response_type: 'token' }, 'unsupported_response_type'],
		[{ response_type: null }, 'unsupported_response_type'],
		[{ resource: `${ORIGIN}/other` }, 'invalid_target'],
		[{ resource: 'https://other.example/mcp' }, 'invalid_target'],
		[{ code_challenge: null }, 'invalid_request'],
		[{ code_challenge: 'short' }, 'invalid_request'],
		[{ code_challenge_method: 'plain' }, 'invalid_request'],
		[{ code_challenge_method: null }, 'invalid_request'],
	] as [Record<string, string | null>, string][]) {
		const { response } = await openPage(server, CLAUDE, more);
		expect(response.status, JSON.stringify(more)).toBe(302);
		const location = new URL(response.headers.get('Location') ?? '');
		expect(location.origin + location.pathname).toBe(CLAUDE.redirect_uri);
		expect(Object.fromEntries(location.searchParams)).toEqual({
			error,
			state: 'st&te=1',
			iss: ORIGIN,
		});
	}
	const { response } = await openPage(server, CLAUDE, { state: 'x'.repeat(1001) });
	expect(new URL(response.headers.get('Location') ?? '').searchParams.get('error')).toBe(
		'invalid_request',
	);
	const { html, number } = await openPage(server, CLAUDE, { state: null, resource: null });
	expect(html).toContain('Connect Claude');
	expect(number).not.toBe('');
});

test('the page keeps to itself', async () => {
	const { response, html } = await openPage(server, CLAUDE, {
		state: '</script><script>alert(1)</script>',
	});
	expect(html).not.toContain('alert(1)');
	expect(response.headers.get('Content-Type')).toMatch(/^text\/html/);
	expect(response.headers.get('Cache-Control')).toBe('no-store');
	expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
	expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
	const policy = response.headers.get('Content-Security-Policy') ?? '';
	for (const rule of [
		"default-src 'none'",
		"connect-src 'self'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'",
	]) {
		expect(policy).toContain(rule);
	}
	expect(policy).not.toContain('unsafe');
	const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1];
	expect(html).toContain(`nonce="${nonce}"`);
	const other = await openPage(server);
	expect(other.response.headers.get('Content-Security-Policy')).not.toContain(nonce);

	const [cookie = ''] = response.headers.getSetCookie();
	for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/oauth', 'Max-Age=900']) {
		expect(cookie).toContain(part);
	}
});

test('it speaks the language of the browser', async () => {
	const browser = await openPage(server);
	const page = async (language: string) =>
		(await browser.load({ 'Accept-Language': language })).text();
	const portuguese = await page('pt-BR,pt;q=0.9,en;q=0.8');
	expect(portuguese).toContain('Conectar o Claude ao gymdrn');
	expect(portuguese).toMatch(/<html lang="pt/);
	expect(await page('en-US,en;q=0.9,pt;q=0.8')).toMatch(/<html lang="en/);
	expect(await page('de')).toContain('Connect Claude to gymdrn');
	expect((await browse(server, '?', {})).response.headers.get('Content-Type')).toMatch(
		/^text\/html/,
	);
});

test('a page loaded again shows the same number, and two pages do not mix', async () => {
	const browser = await openPage(server);
	const before = await count('agent_requests');
	for (let i = 0; i < 25; i++) {
		expect(await (await browser.load()).text()).toContain(
			`${browser.number.slice(0, 3)} ${browser.number.slice(3)}`,
		);
	}
	expect(await count('agent_requests')).toBe(before);

	const other = await openPage(server, CHATGPT);
	expect(other.number).not.toBe(browser.number);
	for (const [name, value] of other.cookies) browser.cookies.set(name, value);
	await appApi(server, phone).approve(other.number);
	expect(await browser.status()).toEqual({ state: 'waiting' });

	// Someone else with the same address gets a number of their own, and can't see this one.
	const stranger = await browse(server, browser.query);
	expect(stranger.number).not.toBe(browser.number);
	await appApi(server, phone).approve(browser.number);
	expect(await stranger.status()).toEqual({ state: 'waiting' });
	expect((await browser.status()).state).toBe('done');
	stranger.cookies.clear();
	expect(await stranger.status()).toEqual({ state: 'expired' });
});

test('a page loaded again after the approval still brings the code', async () => {
	const browser = await openPage(server);
	const app = appApi(server, phone);
	await app.approve(browser.number);
	const before = await count('agent_requests');
	later(6 * MINUTE);
	expect((await browser.load()).status).toBe(200);
	expect(await count('agent_requests')).toBe(before);
	const code = (await browser.location()).searchParams.get('code') ?? '';
	expect((await browser.load()).status, 'also when the way back was lost').toBe(200);
	const next = (await browser.location()).searchParams.get('code') ?? '';
	expect(next).not.toBe(code);
	expect((await exchange(server, browser, next)).status).toBe(200);

	expect(numberOn(await (await browser.load()).text()), 'used, so it starts again').not.toBe(
		browser.number,
	);
	const no = await openPage(server);
	const { id } = (await (await app.look(no.number)).json()) as { id: string };
	await app.answer(id, 'refuse');
	expect(numberOn(await (await no.load()).text())).not.toBe(no.number);
	expect(await no.status()).toEqual({ state: 'waiting' });
});

test('everybody together can open 30 pages in 15 minutes', async () => {
	atWindowStart();
	const waiting = await openPage(server);
	for (let i = 1; i < 30; i++) expect((await openPage(server)).response.status).toBe(200);
	const { response } = await openPage(server);
	expect(response.status).toBe(429);
	expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
	const saved = await count('attempts');
	for (let i = 0; i < 5; i++) expect((await openPage(server)).response.status).toBe(429);
	expect(await count('attempts'), 'a refused page writes nothing').toBe(saved);
	expect((await waiting.load()).status, 'an open one goes on').toBe(200);
	await appApi(server, phone).approve(waiting.number);
	expect((await waiting.status()).state).toBe('done');
	later(16 * MINUTE);
	expect((await openPage(server)).response.status).toBe(200);
}, 20_000);

test('one address can open 10 pages in 15 minutes, and another is not held back', async () => {
	atWindowStart();
	const address = '203.0.113.7';
	for (let i = 0; i < 10; i++) {
		expect((await openPage(server, CLAUDE, {}, address)).response.status).toBe(200);
	}
	const { response, html } = await openPage(server, CLAUDE, {}, address);
	expect(response.status).toBe(429);
	expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
	expect(html).toContain('Too many tries');
	for (let i = 0; i < 25; i++) await openPage(server, CLAUDE, {}, address);
	expect((await openPage(server)).response.status, 'nor by what was refused').toBe(200);
	const { code } = await server.invite(owner);
	const signIn = await server.call('POST', '/api/sign-in', {
		body: { code, token: newToken(), phone: 'iPhone' },
		address,
	});
	expect(signIn.status, 'signing a phone in is counted apart').toBe(200);
	later(16 * MINUTE);
	expect((await openPage(server, CLAUDE, {}, address)).response.status).toBe(200);
}, 20_000);

test('addresses of the same IPv6 network count together', async () => {
	atWindowStart();
	const from = async (address: string) =>
		(await openPage(server, CLAUDE, {}, address)).response.status;
	for (let i = 0; i < 10; i++) expect(await from(`2001:db8:1:2::${i + 1}`)).toBe(200);
	expect(await from('2001:db8:1:2:a:b:c:d')).toBe(429);
	expect(await from('2001:db8:1:3::1')).toBe(200);
}, 20_000);

test('pages opened at the same time can not pass the limit either', async () => {
	atWindowStart();
	for (let i = 0; i < 29; i++) await openPage(server);
	const saved = await tries();
	const pages = await Promise.all(Array.from({ length: 12 }, () => openPage(server)));
	expect(pages.filter(({ response }) => response.status === 200)).toHaveLength(1);
	expect(await tries(), 'and the refused write nothing').toEqual({
		rows: saved.rows + 1,
		sum: saved.sum + 2,
	});
}, 20_000);

test('one address opening many pages at once does not use up the ones of everybody', async () => {
	atWindowStart();
	const address = '203.0.113.9';
	const pages = await Promise.all(
		Array.from({ length: 30 }, () => openPage(server, CLAUDE, {}, address)),
	);
	expect(pages.filter(({ response }) => response.status === 200)).toHaveLength(10);
	expect(await tries(), 'and the refused write nothing').toEqual({ rows: 2, sum: 20 });
	expect((await openPage(server)).response.status).toBe(200);
}, 20_000);

test('one address never gets more than its 10 of everybody’s 30, whenever it comes', async () => {
	const address = '203.0.113.10';
	const open = async (times: number) => {
		for (let i = 0; i < times; i++) await openPage(server, CLAUDE, {}, address);
	};
	atWindowStart();
	later(5 * MINUTE);
	await openPage(server);
	later(MINUTE);
	await open(1);
	later(14.5 * MINUTE);
	await openPage(server);
	await open(9);
	later(MINUTE);
	await open(10);
	const all = await server.DB.prepare("SELECT count FROM attempts WHERE key = 'oauth:all'").first<{
		count: number;
	}>();
	expect(all?.count).toBeLessThanOrEqual(11);
}, 20_000);

/** Every row in `attempts`, and all they count together. */
async function tries() {
	return server.DB.prepare(
		'SELECT count(*) AS rows, coalesce(sum(count), 0) AS sum FROM attempts',
	).first<{ rows: number; sum: number }>() as Promise<{ rows: number; sum: number }>;
}

test('the 15 minutes of an address last as long as everybody’s when those are newer', async () => {
	const edge = Math.ceil(Date.now() / (15 * MINUTE)) * 15 * MINUTE;
	const count = (key: string, now: number) =>
		countAttemptPair(
			server.env,
			{ key: 'oauth:all', maxAttempts: 30 },
			{ key, maxAttempts: 10 },
			now,
		);
	await count('oauth:early', edge - 2);
	// A request from just after the edge is counted first.
	await count('oauth:other', edge + 1);
	await count('oauth:early', edge - 1);
	await count('oauth:late', edge - 1);
	const { results } = await server.DB.prepare(
		"SELECT DISTINCT resets_at AS at FROM attempts WHERE key LIKE 'oauth:%'",
	).all();
	expect(results).toEqual([{ at: edge + 15 * MINUTE }]);
});

test('a number that is taken is drawn again', async () => {
	const real = crypto.getRandomValues.bind(crypto);
	let same = 2;
	vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
		if (array instanceof Uint32Array && same > 0) {
			same--;
			array.fill(7);
			return array;
		}
		return real(array);
	});
	const [first, second] = [await openPage(server), await openPage(server)];
	expect(same, 'both drew the same one').toBe(0);
	expect(first.number).toBe('000007');
	expect(second.response.status).toBe(200);
	expect(second.number).toMatch(/^\d{6}$/);
	expect(second.number).not.toBe(first.number);
});

test('a number belongs to the first person who types it', async () => {
	const { number } = await openPage(server);
	const ana = appApi(server, phone);
	const caio = appApi(server, await person('Caio'));
	const { id } = (await (await ana.look(number)).json()) as { id: string };
	expect((await (await ana.look(number)).json()) as object).toMatchObject({ id });
	const other = await caio.look(number);
	expect(other.status).toBe(401);
	expect(await other.json()).toEqual({ error: 'code' });
	expect((await caio.answer(id, 'approve')).status).toBe(404);
	expect((await caio.answer(id, 'refuse')).status).toBe(404);
	expect((await ana.answer(id, 'approve')).status).toBe(204);
	const again = await ana.look(number);
	expect(again.status, 'already answered').toBe(401);
});

test('two people at once: only one gets the number', async () => {
	const { number } = await openPage(server);
	const others = await Promise.all([person('Bia'), person('Caio'), person('Duda')]);
	const looks = await Promise.all(others.map((token) => appApi(server, token).look(number)));
	expect(looks.map(({ status }) => status).sort()).toEqual([200, 401, 401]);
});

test('a number can not be found by trying', async () => {
	const app = appApi(server, phone);
	const { number } = await openPage(server);
	const wrong = number === '000000' ? '000001' : '000000';
	for (let i = 0; i < 10; i++) expect((await app.look(wrong)).status).toBe(401);
	const blocked = await app.look(number);
	expect(blocked.status).toBe(429);
	expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
	expect((await appApi(server, await person('Caio')).look(number)).status).toBe(200);
	for (const bad of ['', '12345', '1234567', 'abcdef', 123456, null, "1' OR 1=1"]) {
		const response = await server.call('POST', '/api/agents/requests', {
			token: await person(),
			body: { number: bad },
		});
		expect([400, 401], String(bad)).toContain(response.status);
	}
});

test('a number and an approval both run out', async () => {
	const app = appApi(server, phone);
	const old = await openPage(server);
	const looked = await openPage(server);
	const { id } = (await (await app.look(looked.number)).json()) as { id: string };
	const approved = await openPage(server);
	await app.approve(approved.number);
	later(5 * MINUTE + 1000);
	expect((await app.look(old.number)).status).toBe(401);
	expect((await app.answer(id, 'approve')).status).toBe(404);
	expect(await old.status()).toEqual({ state: 'expired' });
	expect(numberOn(await (await old.load()).text())).not.toBe(old.number);
	expect((await approved.status()).state, 'there is time to come back').toBe('done');
	later(6 * MINUTE);
	expect(await approved.status()).toEqual({ state: 'expired' });
});

test('refusing and cancelling both tell the app no', async () => {
	const app = appApi(server, phone);
	const refusedPage = await openPage(server);
	const { id } = (await (await app.look(refusedPage.number)).json()) as { id: string };
	expect((await app.answer(id, 'refuse')).status).toBe(204);
	expect((await app.answer(id, 'refuse')).status).toBe(204);
	expect((await app.answer(id, 'approve')).status).toBe(404);

	const cancelled = await openPage(server);
	await cancelled.cancel();
	expect((await app.look(cancelled.number)).status).toBe(401);

	const late = await openPage(server);
	await app.approve(late.number);
	const code = (await late.location()).searchParams.get('code') ?? '';
	await late.cancel();
	await refused(await exchange(server, late, code), 'invalid_grant');

	for (const page of [refusedPage, cancelled, late]) {
		expect(Object.fromEntries((await page.location()).searchParams)).toEqual({
			error: 'access_denied',
			state: 'st&te=1',
			iss: ORIGIN,
		});
	}
	expect(await app.list()).toEqual([]);
});

test('another site can not ask for the code or cancel', async () => {
	const browser = await openPage(server);
	await appApi(server, phone).approve(browser.number);
	for (const action of ['status', 'cancel']) {
		const response = await browser.request(
			'POST',
			`/api/oauth/authorize/${action}${browser.query}`,
			{ Origin: 'https://evil.example' },
		);
		expect(response.status).toBe(403);
		expect(await response.text()).not.toContain('code');
	}
	expect((await browser.status()).state).toBe('done');
});

test('a code works once, for the app that asked, with its secret', async () => {
	const { browser, code } = await collected();
	for (const [more, error] of [
		[{ code_verifier: newToken() }, 'invalid_grant'],
		[{ code_verifier: 'short' }, 'invalid_request'],
		[{ code_verifier: '' }, 'invalid_request'],
		[{ client_id: CHATGPT.client_id }, 'invalid_grant'],
		[{ redirect_uri: CHATGPT.redirect_uri }, 'invalid_grant'],
		[{ resource: `${ORIGIN}/other` }, 'invalid_target'],
		[{ code: newToken() }, 'invalid_grant'],
		[{ code: '' }, 'invalid_request'],
		[{ grant_type: 'password' }, 'unsupported_grant_type'],
		[{ grant_type: '' }, 'invalid_request'],
	] as [Record<string, string>, string][]) {
		await refused(await exchange(server, browser, code, more), error);
	}
	const answers = await Promise.all([1, 2, 3].map(() => exchange(server, browser, code)));
	expect(answers.map(({ status }) => status).sort()).toEqual([200, 400, 400]);
	const good = answers.find(({ status }) => status === 200);
	await refused(await exchange(server, browser, code), 'invalid_grant');
	expect(await appApi(server, phone).list()).toHaveLength(1);
	expect(await browser.status(), 'no second code after the first was used').toEqual({
		state: 'expired',
	});
	expect((await mcp(server, (await tokens(good as Response)).access_token)).status).toBe(200);
});

test('a code runs out in 2 minutes, and the page can get another', async () => {
	const { browser, code } = await collected();
	later(2 * MINUTE + 1000);
	await refused(await exchange(server, browser, code), 'invalid_grant');
	const next = (await browser.location()).searchParams.get('code') ?? '';
	expect(next).not.toBe(code);
	const last = (await browser.location()).searchParams.get('code') ?? '';
	await refused(await exchange(server, browser, next), 'invalid_grant');
	expect((await exchange(server, browser, last)).status).toBe(200);
});

test('the token address reads forms only, and is never closed by address', async () => {
	const post = (type: string, body: string) =>
		server.app.request(
			`${ORIGIN}/api/oauth/token`,
			{ method: 'POST', headers: { 'Content-Type': type }, body },
			server.env,
		);
	await refused(
		await post('application/json', '{"grant_type":"refresh_token"}'),
		'invalid_request',
	);
	const form = 'application/x-www-form-urlencoded';
	await refused(
		await post(form, 'grant_type=refresh_token&grant_type=refresh_token'),
		'invalid_request',
	);
	expect((await post(form, `grant_type=${'x'.repeat(11_000)}`)).status).toBe(413);
	for (let i = 0; i < 30; i++) await refused(await renew(server, newToken()), 'invalid_grant');
	expect((await exchange(server, ...(await ready()))).status).toBe(200);
});
async function ready() {
	const { browser, code } = await collected();
	return [browser, code] as const;
}

test('renewing gives new tokens, and the old access stops', async () => {
	const first = await connect(server, phone);
	const second = await tokens(await renew(server, first.refresh_token));
	expect(second.expires_in).toBe(3600);
	expect(new Set([...tokenPair(first), ...tokenPair(second)]).size).toBe(4);
	expect((await mcp(server, first.access_token)).status).toBe(401);
	expect((await mcp(server, second.access_token)).status).toBe(200);
	expect(await appApi(server, phone).list(), 'still one agent').toHaveLength(1);
	await refused(await renew(server, second.refresh_token, CHATGPT), 'invalid_grant');
	await refused(await renew(server, second.access_token), 'invalid_grant');
	const other = { resource: 'https://other.example/mcp' };
	await refused(await renew(server, second.refresh_token, CLAUDE, other), 'invalid_target');
	expect((await renew(server, second.refresh_token)).status).toBe(200);
});
const tokenPair = ({ access_token, refresh_token }: Tokens) => [access_token, refresh_token];

test('a lost answer, or two at once, end with the same tokens', async () => {
	const first = await connect(server, phone);
	const answers = await Promise.all(
		[1, 2, 3, 4].map(async () => tokens(await renew(server, first.refresh_token))),
	);
	const again = await tokens(await renew(server, first.refresh_token));
	expect(new Set([...answers, again].flatMap(tokenPair)).size).toBe(2);
	expect((await mcp(server, again.access_token)).status).toBe(200);
});

/** Renews with `refresh`, and does `meanwhile` in the moment before the new tokens are saved. */
async function renewSlowly(refresh: string, meanwhile: () => Promise<void>): Promise<Response> {
	const { DB } = server;
	let held = false;
	server.env.DB = {
		batch: DB.batch.bind(DB),
		prepare(sql: string) {
			const statement = DB.prepare(sql);
			if (held || !/update agents\s+set token_hash/i.test(sql)) return statement;
			held = true;
			return {
				bind: (...values: unknown[]) => ({
					async run() {
						server.env.DB = DB;
						await meanwhile();
						return statement.bind(...values).run();
					},
				}),
			};
		},
	} as D1Database;
	const response = await renew(server, refresh);
	server.env.DB = DB;
	expect(held).toBe(true);
	return response;
}

test('of two at once, the slower one gets the same tokens even when they are in use already', async () => {
	const first = await connect(server, phone);
	let winner: Tokens | undefined;
	const slower = await renewSlowly(first.refresh_token, async () => {
		winner = await tokens(await renew(server, first.refresh_token));
		expect((await mcp(server, winner.access_token)).status).toBe(200);
	});
	expect(tokenPair(await tokens(slower))).toEqual(tokenPair(winner as Tokens));
	await refused(await renew(server, first.refresh_token), 'invalid_grant');
	expect((await renew(server, (winner as Tokens).refresh_token)).status).toBe(200);
});

test('also with the old refresh token in the last minute', async () => {
	const first = await connect(server, phone);
	await tokens(await renew(server, first.refresh_token));
	later(HOUR - MINUTE / 2);
	let winner: Tokens | undefined;
	const slower = await renewSlowly(first.refresh_token, async () => {
		winner = await tokens(await renew(server, first.refresh_token));
		expect((await mcp(server, winner.access_token)).status).toBe(200);
	});
	expect(tokenPair(await tokens(slower))).toEqual(tokenPair(winner as Tokens));
});

test('a slower one gets nothing once the agent was ended, or has gone further', async () => {
	const app = appApi(server, phone);
	const ended = await connect(server, phone);
	const [agent] = await app.list();
	const none = await renewSlowly(ended.refresh_token, async () => {
		await app.end(agent?.id ?? '');
	});
	await refused(none, 'invalid_grant');

	const first = await connect(server, phone);
	const older = await renewSlowly(first.refresh_token, async () => {
		const second = await tokens(await renew(server, first.refresh_token));
		await tokens(await renew(server, second.refresh_token));
	});
	await refused(older, 'invalid_grant');
});

test('the answer that comes again says how long it still lasts', async () => {
	const first = await connect(server, phone);
	const second = await tokens(await renew(server, first.refresh_token));
	later(20 * MINUTE);
	const again = await tokens(await renew(server, first.refresh_token));
	expect(tokenPair(again)).toEqual(tokenPair(second));
	expect(again.expires_in).toBeLessThanOrEqual(40 * 60);
	expect(again.expires_in).toBeGreaterThan(39 * 60);
	later(DAY);
	const fresh = await tokens(await renew(server, first.refresh_token));
	expect(fresh.expires_in).toBe(3600);
	expect((await mcp(server, fresh.access_token)).status).toBe(200);
});

test('an old refresh token is over once what it gave was used', async () => {
	const first = await connect(server, phone);
	const second = await tokens(await renew(server, first.refresh_token));
	expect((await mcp(server, second.access_token)).status).toBe(200);
	await refused(await renew(server, first.refresh_token), 'invalid_grant');

	const third = await tokens(await renew(server, second.refresh_token));
	const fourth = await tokens(await renew(server, third.refresh_token));
	await refused(await renew(server, second.refresh_token), 'invalid_grant');
	expect((await mcp(server, fourth.access_token)).status).toBe(200);
});

/** Renews with `refresh` in the moment before a tool request clears the way back. */
async function renewDuring(access: string, refresh: string): Promise<Tokens> {
	const { DB } = server;
	let during: Tokens | undefined;
	server.env.DB = {
		batch: DB.batch.bind(DB),
		prepare(sql: string) {
			const statement = DB.prepare(sql);
			if (
				!/update agents\s+set[^?]*previous_refresh_hash = (NULL|CASE)|set last_seen_at/i.test(sql)
			)
				return statement;
			return {
				bind: (...values: unknown[]) => ({
					async run() {
						during ??= await tokens(await renew(server, refresh));
						return statement.bind(...values).run();
					},
				}),
			};
		},
	} as D1Database;
	await mcp(server, access);
	server.env.DB = DB;
	if (!during) throw new Error('The tool request cleared nothing');
	return during;
}

test('a renewal during a tool request keeps its way back', async () => {
	const first = await connect(server, phone);
	const second = await tokens(await renew(server, first.refresh_token));
	const during = await renewDuring(second.access_token, second.refresh_token);
	const again = await tokens(await renew(server, second.refresh_token));
	expect(tokenPair(again)).toEqual(tokenPair(during));
});

test.each([
	['soon after the last use', 0],
	['a day after the last use', DAY],
])('so does one with the old refresh token in the last minute, %s', async (_, wait) => {
	const first = await connect(server, phone);
	later(wait);
	const second = await tokens(await renew(server, first.refresh_token));
	later(HOUR - MINUTE / 2);
	const during = await renewDuring(second.access_token, first.refresh_token);
	expect(tokenPair(during)).not.toEqual(tokenPair(second));
	const again = await tokens(await renew(server, first.refresh_token));
	expect(tokenPair(again)).toEqual(tokenPair(during));
});

test('an agent that keeps renewing has to wait, and keeps its connection', async () => {
	let { refresh_token } = await connect(server, phone);
	for (let i = 0; i < 20; i++) {
		({ refresh_token } = await tokens(await renew(server, refresh_token)));
	}
	const row = () => server.DB.prepare('SELECT * FROM agents ORDER BY created_at DESC').first();
	const [agent, saved] = [await row(), await tries()];
	const waiting = await renew(server, refresh_token);
	expect(waiting.status).toBe(429);
	expect(Number(waiting.headers.get('Retry-After'))).toBeGreaterThan(0);
	expect(waiting.headers.get('Cache-Control')).toBe('no-store');
	expect(await waiting.json(), 'not invalid_grant, or the app forgets it').toEqual({
		error: 'temporarily_unavailable',
	});
	expect([await row(), await tries()], 'a refused one writes nothing').toEqual([agent, saved]);
	const other = await connect(server, await person('Caio'));
	expect((await renew(server, other.refresh_token)).status).toBe(200);
	later(16 * MINUTE);
	const next = await tokens(await renew(server, refresh_token));
	expect((await mcp(server, next.access_token)).status).toBe(200);
}, 20_000);

test('at its limit, an agent still gets what the same request just got', async () => {
	let { refresh_token } = await connect(server, phone);
	for (let i = 0; i < 19; i++) {
		({ refresh_token } = await tokens(await renew(server, refresh_token)));
	}
	const { DB } = server;
	let winner: Tokens | undefined;
	// Sent twice: the other one takes the last renewal once this one has read its row.
	server.env.DB = {
		prepare(sql: string) {
			const statement = DB.prepare(sql);
			if (winner || !/insert into "attempts"/i.test(sql)) return statement;
			return {
				bind: (...values: unknown[]) => {
					const held = async (run: 'all' | 'raw') => {
						server.env.DB = DB;
						winner = await tokens(await renew(server, refresh_token));
						return statement.bind(...values)[run]();
					};
					return { all: () => held('all'), raw: () => held('raw') };
				},
			};
		},
	} as unknown as D1Database;
	const slower = await tokens(await renew(server, refresh_token));
	expect(winner).toBeDefined();
	expect(tokenPair(slower)).toEqual(tokenPair(winner as Tokens));
}, 20_000);

test('an agent only writes when the person was told so, and renewing keeps it that way', async () => {
	const { token: ana, userId } = await server.signIn((await server.invite(owner, 'Ana')).code);
	const change = async (access: string) => {
		const args = { name: 'X', exercises: [{ exerciseId: 'Plank', sets: [{}] }] };
		const params = { name: 'create_routine', arguments: args };
		const response = await mcp(server, access, 'tools/call', params);
		const { result } = (await response.json()) as { result: { isError?: boolean } };
		return !result.isError;
	};
	// An app from before this, or one that says anything else, approves reading only.
	for (const approval of [undefined, {}, { canWrite: 'true' }, { canWrite: 1 }, '{']) {
		const { access_token } = await connect(server, ana, CLAUDE, approval);
		expect(await change(access_token), JSON.stringify(approval)).toBe(false);
	}
	expect((await appApi(server, ana).list()).map(({ canWrite }) => canWrite)).not.toContain(true);
	await server.DB.prepare('DELETE FROM agents WHERE user_id = ?').bind(userId).run();
	await server.DB.prepare('DELETE FROM attempts').run();
	const first = await connect(server, ana, CLAUDE, { canWrite: true });
	expect(await change(first.access_token)).toBe(true);
	const next = await tokens(await renew(server, first.refresh_token));
	expect(await change(next.access_token)).toBe(true);
	expect((await appApi(server, ana).list()).map(({ canWrite }) => canWrite)).toEqual([true]);
});

test('a second yes does not add writing to the first', async () => {
	const browser = await openPage(server);
	const api = appApi(server, phone);
	const id = await api.approve(browser.number);
	expect((await api.answer(id, 'approve', { canWrite: true })).status).toBe(204);
	const row = await server.DB.prepare('SELECT can_write AS yes FROM agent_requests WHERE id = ?')
		.bind(id)
		.first();
	expect(row).toEqual({ yes: 0 });
});

test('the same answer again is never refused', async () => {
	const first = await connect(server, phone);
	const second = await tokens(await renew(server, first.refresh_token));
	for (let i = 0; i < 25; i++) {
		expect(tokenPair(await tokens(await renew(server, first.refresh_token)))).toEqual(
			tokenPair(second),
		);
	}
}, 20_000);

test('access lasts an hour, and the test token for the owner has no end', async () => {
	const { access_token, refresh_token } = await connect(server, phone);
	const { userId } = await server.signIn((await server.invite(owner)).code);
	const test = await server.connectAgent(userId);
	later(HOUR - 5000);
	expect((await mcp(server, access_token)).status).toBe(200);
	later(10_000);
	expect((await mcp(server, access_token)).status).toBe(401);
	expect((await mcp(server, test.token)).status).toBe(200);
	const next = await tokens(await renew(server, refresh_token));
	expect((await mcp(server, next.access_token)).status).toBe(200);
});

test('an agent not used for 90 days is out, and renewing alone is not use', async () => {
	const used = await connect(server, phone);
	const idle = await connect(server, phone, CHATGPT);
	later(60 * DAY);
	const next = await tokens(await renew(server, used.refresh_token));
	expect((await mcp(server, next.access_token)).status).toBe(200);
	const kept = await tokens(await renew(server, idle.refresh_token, CHATGPT));
	later(31 * DAY);
	await refused(await renew(server, kept.refresh_token, CHATGPT), 'invalid_grant');
	expect((await appApi(server, phone).list()).map(({ name }) => name)).toEqual(['Claude']);
	expect((await renew(server, next.refresh_token)).status).toBe(200);

	const { userId } = await server.signIn((await server.invite(owner)).code);
	const test = await server.connectAgent(userId);
	later(91 * DAY);
	expect((await mcp(server, test.token)).status).toBe(401);
});

test('each person sees and ends only their own agents', async () => {
	const ana = appApi(server, phone);
	const caio = appApi(server, await person('Caio'));
	const { access_token, refresh_token } = await connect(server, phone);
	await connect(server, phone, CLAUDE_CODE);
	const [claude, code] = await ana.list();
	expect([claude?.name, code?.name]).toEqual(['Claude', 'Claude Code']);
	expect(await caio.list()).toEqual([]);
	expect((await caio.end(claude?.id ?? '')).status).toBe(204);
	expect(await ana.list()).toHaveLength(2);
	expect((await mcp(server, access_token)).status).toBe(200);

	expect((await ana.end(claude?.id ?? '')).status).toBe(204);
	expect((await ana.end(claude?.id ?? '')).status).toBe(204);
	expect((await mcp(server, access_token)).status).toBe(401);
	await refused(await renew(server, refresh_token), 'invalid_grant');
	expect(await ana.list()).toHaveLength(1);
});

test('the owner sees and ends the agents of everybody', async () => {
	const { id: ana, code } = await server.invite(owner, 'Ana');
	const { token: anas } = await server.signIn(code);
	const { access_token } = await connect(server, anas);
	await connect(server, anas, CHATGPT);
	const people = async () =>
		(await (await server.call('GET', '/api/people', { token: owner })).json()) as Person[];
	const agents = async () => (await people()).find(({ id }) => id === ana)?.agents;
	const [claude, chatgpt] = (await agents()) ?? [];
	expect(claude).toEqual({
		id: expect.any(String),
		name: 'Claude',
		createdAt: expect.any(Number),
		lastSeenAt: expect.any(Number),
	});
	expect(chatgpt?.name).toBe('ChatGPT');
	expect((await people()).every((person) => Array.isArray(person.agents))).toBe(true);
	expect((await appApi(server, phone).end(claude?.id ?? '')).status, 'others can not').toBe(204);
	expect(await agents()).toHaveLength(2);
	expect((await appApi(server, owner).end(claude?.id ?? '')).status).toBe(204);
	expect((await agents())?.map(({ name }) => name)).toEqual(['ChatGPT']);
	expect((await mcp(server, access_token)).status).toBe(401);
	later(91 * DAY);
	expect(await agents(), 'not one that is out by itself').toEqual([]);
});

test('connecting removes the agents this person has not used for 90 days', async () => {
	const other = await person('Caio');
	await connect(server, phone);
	await connect(server, other);
	const before = (await count('agents')) ?? 0;
	later(91 * DAY);
	await connect(server, phone, CHATGPT);
	expect(await count('agents'), 'one gone, one new').toBe(before);
	expect((await appApi(server, phone).list()).map(({ name }) => name)).toEqual(['ChatGPT']);
});

test('ending an agent while it renews leaves it ended', async () => {
	const app = appApi(server, phone);
	const { refresh_token } = await connect(server, phone);
	const [agent] = await app.list();
	const [renewed] = await Promise.all([renew(server, refresh_token), app.end(agent?.id ?? '')]);
	expect(await app.list()).toEqual([]);
	if (renewed.status === 200) {
		expect((await mcp(server, (await tokens(renewed)).access_token)).status).toBe(401);
	}
	await refused(await renew(server, refresh_token), 'invalid_grant');
});

test('only a signed-in phone can approve, list or end', async () => {
	const { access_token } = await connect(server, phone);
	for (const token of [undefined, newToken(), access_token]) {
		for (const [method, path] of [
			['POST', '/api/agents/requests'],
			['POST', '/api/agents/requests/x/approve'],
			['POST', '/api/agents/requests/x/refuse'],
			['GET', '/api/agents'],
			['DELETE', '/api/agents/x'],
		] as const) {
			const body = method === 'POST' ? { number: '123456' } : undefined;
			const response = await server.call(method, path, { token, body });
			expect(response.status, `${method} ${path}`).toBe(401);
			expect(await response.json()).toEqual({ error: 'session' });
		}
	}
});

test('no code, token or browser secret is saved as it is', async () => {
	const { browser, code } = await collected();
	const got = await connect(server, phone);
	const next = await tokens(await renew(server, got.refresh_token));
	const { results } = await server.DB.prepare(
		"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'",
	).all<{ name: string }>();
	const everything = JSON.stringify(
		await Promise.all(
			results.map(
				async ({ name }) => (await server.DB.prepare(`SELECT * FROM "${name}"`).all()).results,
			),
		),
	);
	expect(everything).toContain(CLAUDE.redirect_uri);
	for (const secret of [code, ...browser.cookies.values(), ...tokenPair(got), ...tokenPair(next)]) {
		expect(secret.length).toBeGreaterThan(30);
		expect(everything).not.toContain(secret);
	}
});

test('old requests are cleared, and a removed person leaves nothing', async () => {
	// Other tests leave some from a time they made up.
	await server.DB.prepare('DELETE FROM agent_requests').run();
	const { id, code } = await server.invite(owner, 'Gone');
	const gone = (await server.signIn(code)).token;
	const { refresh_token } = await connect(server, gone);
	const { number } = await openPage(server);
	await appApi(server, gone).look(number);
	await server.DB.prepare('PRAGMA foreign_keys = ON').run();
	await server.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
	await refused(await renew(server, refresh_token), 'invalid_grant');
	later(2 * DAY);
	await openPage(server);
	expect(await count('agent_requests')).toBe(1);
});

test('the version already live can still write an agent', async () => {
	const { userId } = await server.signIn((await server.invite(owner)).code);
	const { token: access } = await server.connectAgent(userId);
	expect((await mcp(server, access)).status).toBe(200);
	await refused(await token(server, { grant_type: 'refresh_token' }), 'invalid_request');
});

test('no lookup reads a whole table', async () => {
	const seen = new Set<string>();
	const { DB } = server;
	const prepare = DB.prepare.bind(DB);
	server.env.DB = {
		prepare(sql: string) {
			seen.add(sql);
			return prepare(sql);
		},
		batch: DB.batch.bind(DB),
	} as D1Database;
	const got = await connect(server, phone);
	const next = await tokens(await renew(server, got.refresh_token));
	await renew(server, got.refresh_token);
	await mcp(server, next.access_token);
	const page = await openPage(server);
	await page.load();
	const { id } = (await (await appApi(server, phone).look(page.number)).json()) as { id: string };
	await appApi(server, phone).answer(id, 'refuse');
	await (await openPage(server)).cancel();
	await appApi(server, phone).list();
	await appApi(server, phone).end('x');
	expect(seen.size).toBeGreaterThan(5);
	for (const sql of seen) {
		if (!/^\s*(select|insert|update|delete)/i.test(sql)) continue;
		const values = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => 1);
		const plan = await prepare(`EXPLAIN QUERY PLAN ${sql}`)
			.bind(...values)
			.all<{ detail: string }>();
		for (const { detail } of plan.results) expect(detail, sql).not.toMatch(/^SCAN (?!CONSTANT)/);
	}
});
