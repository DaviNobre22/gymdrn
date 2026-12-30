import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { type Server, startServer } from './test/server';

const ENDPOINT = 'https://web.push.apple.com/QGuQyavXutnMH';
const START = Date.UTC(2026, 11, 30, 12);

let server: Server;
let token: string;
const push = vi.fn<typeof fetch>();

beforeAll(async () => {
	server = await startServer();
}, 30_000);
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: START });
	push.mockReset();
	push.mockImplementation(async () => new Response(null, { status: 201 }));
	vi.stubGlobal('fetch', push);
	server.restAlerts.forget();
	({ token } = await server.owner());
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
afterAll(() => server?.stop());

const call = (method: string, path: string, body?: unknown) =>
	server.call(method, `/api/rest-alert${path}`, { token, body });
const set = (inMs: number | null, order = Date.now()) => call('PUT', '', { inMs, order });

async function key(): Promise<string> {
	return ((await (await call('GET', '/key')).json()) as { key: string }).key;
}

async function register(endpoint = ENDPOINT) {
	const publicKey = await key();
	expect((await call('PUT', '/phone', { endpoint })).status).toBe(204);
	return publicKey;
}

const bytes = (text: string) =>
	Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
		char.charCodeAt(0),
	);
const json = (text: string) => JSON.parse(new TextDecoder().decode(bytes(text)));

test('when the rest ends, the phone gets one push that its push service can trust', async () => {
	const publicKey = await register();
	expect((await set(120_000)).status).toBe(204);
	expect(server.restAlerts.alarms()).toEqual([START + 120_000]);
	expect(push).not.toHaveBeenCalled();

	vi.setSystemTime(START + 120_000);
	await server.restAlerts.ring();

	expect(push).toHaveBeenCalledTimes(1);
	const [url, init] = push.mock.calls[0] ?? [];
	expect(url).toBe(ENDPOINT);
	// Nothing about the workout goes through the server or the push service.
	expect(init?.body).toBeUndefined();
	const headers = new Headers(init?.headers);
	expect(headers.get('Urgency')).toBe('high');
	expect(Number(headers.get('TTL'))).toBeLessThanOrEqual(60);

	const [, jwt = '', sent] =
		/^vapid t=([^,]+), k=(.+)$/.exec(headers.get('Authorization') ?? '') ?? [];
	expect(sent).toBe(publicKey);
	const [head = '', claims = '', signature = ''] = jwt.split('.');
	expect(json(head)).toEqual({ typ: 'JWT', alg: 'ES256' });
	expect(json(claims).aud).toBe('https://web.push.apple.com');
	expect(json(claims).exp * 1000).toBeLessThan(START + 86_400_000);
	const verifier = await crypto.subtle.importKey(
		'raw',
		bytes(publicKey),
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['verify'],
	);
	expect(
		await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			verifier,
			bytes(signature),
			new TextEncoder().encode(`${head}.${claims}`),
		),
	).toBe(true);
});

test('a longer rest moves the push, and a skipped one cancels it', async () => {
	await register();
	await set(120_000, 1);
	await set(135_000, 2);
	expect(server.restAlerts.alarms()).toEqual([START + 135_000]);
	await set(null, 3);
	expect(server.restAlerts.alarms()).toEqual([]);
	await server.restAlerts.ring();
	expect(push).not.toHaveBeenCalled();
});

test('a request that arrives late does not undo a newer one', async () => {
	await register();
	await set(null, START + 2);
	expect((await set(120_000, START + 1)).status).toBe(204);
	expect(server.restAlerts.alarms()).toEqual([]);
	// The phone's clock was put back: that is not a late request.
	await set(120_000, START - 3_600_000);
	expect(server.restAlerts.alarms()).toEqual([START + 120_000]);
});

test('an alarm that rings much too late says nothing', async () => {
	await register();
	await set(60_000);
	vi.setSystemTime(START + 60_000 + 30_000);
	await server.restAlerts.ring();
	expect(push).not.toHaveBeenCalled();
});

test('a push service in trouble is tried again', async () => {
	await register();
	await set(1000);
	vi.setSystemTime(START + 1000);
	push.mockImplementationOnce(async () => new Response(null, { status: 503 }));
	// Cloudflare calls the alarm again when it fails.
	await expect(server.restAlerts.ring()).rejects.toThrow();
});

test.each([401, 403, 404, 410])(
	'after a %i from the push service the phone registers again',
	async (status) => {
		await register();
		await set(1000);
		vi.setSystemTime(START + 1000);
		push.mockImplementationOnce(async () => new Response(null, { status }));
		await server.restAlerts.ring();
		const response = await set(1000);
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'missing' });
		expect(server.restAlerts.alarms()).toEqual([]);
	},
);

test('a phone that registers again starts with nothing waiting', async () => {
	await register();
	await set(60_000, START + 5);
	await register();
	expect(server.restAlerts.alarms()).toEqual([]);
	await set(30_000, START + 1);
	expect(server.restAlerts.alarms()).toEqual([START + 30_000]);
});

test('the key stays the same for a phone', async () => {
	expect(await key()).toBe(await key());
});

test('only addresses of known push services are accepted', async () => {
	await key();
	for (const endpoint of [
		'http://web.push.apple.com/a',
		'https://example.com/a',
		'https://web.push.apple.com.example.com/a',
		'https://notpush.apple.com/a',
		'https://user@web.push.apple.com/a',
		'https://web.push.apple.com:8443/a',
		'https://127.0.0.1/a',
		'nonsense',
		`https://web.push.apple.com/${'a'.repeat(3000)}`,
		7,
	]) {
		expect((await call('PUT', '/phone', { endpoint })).status, String(endpoint)).toBe(400);
	}
	for (const endpoint of [
		'https://fcm.googleapis.com/fcm/send/a',
		'https://updates.push.services.mozilla.com/wpush/v2/a',
		'https://wns2-by3p.notify.windows.com/w/?token=a',
	]) {
		expect((await call('PUT', '/phone', { endpoint })).status, endpoint).toBe(204);
	}
});

test('a time that makes no sense is refused', async () => {
	await register();
	for (const body of [
		{ inMs: -1, order: 1 },
		{ inMs: 3_600_001, order: 1 },
		{ inMs: '5', order: 1 },
		{ inMs: 1000 },
		{ order: 1 },
		[],
		'{',
	]) {
		expect((await call('PUT', '', body)).status, JSON.stringify(body)).toBe(400);
	}
	expect(server.restAlerts.alarms()).toEqual([]);
});

test('only a signed-in phone can use it', async () => {
	for (const [method, path] of [
		['GET', '/key'],
		['PUT', '/phone'],
		['DELETE', '/phone'],
		['PUT', ''],
	] as const) {
		expect((await server.call(method, `/api/rest-alert${path}`)).status).toBe(401);
	}
});

test('turning it off, signing out and being signed out by the owner all forget the phone', async () => {
	await register();
	await set(60_000);
	expect((await call('DELETE', '/phone')).status).toBe(204);
	expect(server.restAlerts.kept()).toBe(0);
	expect(server.restAlerts.alarms()).toEqual([]);

	const ana = await server.invite(token);
	const phone = await server.signIn(ana.code);
	const asAna = (method: string, path: string, body?: unknown) =>
		server.call(method, path, { token: phone.token, body });
	await asAna('GET', '/api/rest-alert/key');
	await asAna('PUT', '/api/rest-alert/phone', { endpoint: ENDPOINT });
	await asAna('PUT', '/api/rest-alert', { inMs: 60_000, order: 1 });
	expect(server.restAlerts.kept()).toBeGreaterThan(0);
	const people = (await (await server.call('GET', '/api/people', { token })).json()) as {
		id: string;
		phones: { id: string }[];
	}[];
	const id = people.find((person) => person.id === ana.id)?.phones[0]?.id;
	await server.call('DELETE', `/api/phones/${id}`, { token });
	expect(server.restAlerts.kept()).toBe(0);
	expect(server.restAlerts.alarms()).toEqual([]);

	await register();
	await set(60_000);
	expect((await server.call('DELETE', '/api/session', { token })).status).toBe(204);
	expect(server.restAlerts.kept()).toBe(0);
	expect(server.restAlerts.alarms()).toEqual([]);
});
