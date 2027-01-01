import { afterAll, beforeAll, expect, test } from 'vitest';
import { type Agent, legacy, MODERN, modern } from './test/agent';
import { newToken, type Server, startServer } from './test/server';

const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SUPPORTED = [MODERN, ...LEGACY];

let server: Server;
let phone: string;
let agent: Agent;

beforeAll(async () => {
	server = await startServer();
	const owner = await server.owner();
	phone = owner.token;
	agent = await server.connectAgent(owner.userId);
}, 30_000);
afterAll(() => server?.stop());

const post = (
	body: unknown,
	headers: Record<string, string> = {},
	token: string | null = agent.token,
) =>
	server.fetchApi('/mcp', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			...headers,
		},
		body: typeof body === 'string' ? body : JSON.stringify(body),
	});

// biome-ignore lint/suspicious/noExplicitAny: whatever the server says is what is being checked
const json = async (response: Response): Promise<any> => response.json();
const send = ({ body, headers }: { body: unknown; headers: Record<string, string> }) =>
	post(body, headers);

test('only a connected agent gets in, and every refusal looks the same', async () => {
	const { body } = legacy('tools/list');
	for (const token of [null, newToken(), 'short', `${agent.token}x`]) {
		const response = await post(body, {}, token);
		expect(response.status).toBe(401);
		expect(response.headers.get('WWW-Authenticate')).toMatch(/^Bearer/);
		expect(await response.text()).not.toContain('search_exercises');
	}
	expect((await post(body)).status).toBe(200);
});

test('a phone can not use /mcp, and an agent can not use the API', async () => {
	expect((await post(legacy('tools/list').body, {}, phone)).status).toBe(401);
	const { token } = agent;
	expect((await server.call('GET', '/api/people', { token })).status).toBe(401);
	expect((await server.call('DELETE', '/api/session', { token })).status).toBe(401);
	const body = { cursor: 0, documents: [] };
	expect((await server.call('POST', '/api/sync', { token, body })).status).toBe(401);
});

test('an agent that was disconnected is out at once', async () => {
	const { userId } = await server.signIn((await server.invite(phone, 'Caio')).code);
	const gone = await server.connectAgent(userId);
	const { body } = legacy('tools/list');
	expect((await post(body, {}, gone.token)).status).toBe(200);
	await server.DB.prepare('DELETE FROM agents WHERE id = ?').bind(gone.id).run();
	expect((await post(body, {}, gone.token)).status).toBe(401);
});

test('when an agent was last seen is written at most once an hour', async () => {
	const seen = async () =>
		(await server.DB.prepare('SELECT last_seen_at AS at FROM agents WHERE id = ?')
			.bind(agent.id)
			.first('at')) as number;
	const set = (at: number) =>
		server.DB.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ?').bind(at, agent.id).run();
	const recent = Date.now() - 60_000;
	await set(recent);
	await post(legacy('tools/list').body);
	expect(await seen()).toBe(recent);
	await set(Date.now() - 2 * 3_600_000);
	await post(legacy('tools/list').body);
	expect(await seen()).toBeGreaterThan(recent);
});

test('the first question of a new agent is written at once, but not its handshake', async () => {
	const { userId } = await server.signIn((await server.invite(phone, 'Duda')).code);
	const fresh = await server.connectAgent(userId);
	const created = Date.now() - 60_000;
	await server.DB.prepare('UPDATE agents SET created_at = ?1, last_seen_at = ?1 WHERE id = ?2')
		.bind(created, fresh.id)
		.run();
	const seen = async () =>
		(await server.DB.prepare('SELECT last_seen_at AS at FROM agents WHERE id = ?')
			.bind(fresh.id)
			.first('at')) as number;
	const ask = () =>
		post(legacy('tools/call', { name: 'list_routines', arguments: {} }).body, {}, fresh.token);
	await post(legacy('tools/list').body, {}, fresh.token);
	expect(await seen(), 'an app looks at the tools as soon as it connects').toBe(created);
	expect((await ask()).status).toBe(200);
	const first = await seen();
	expect(first).toBeGreaterThan(created);
	await ask();
	expect(await seen(), 'then once an hour').toBe(first);
});

test('only POST is answered, even when opened as a page', async () => {
	for (const method of ['GET', 'DELETE', 'PUT']) {
		const response = await server.fetchApi('/mcp', {
			method,
			headers: { 'Sec-Fetch-Mode': 'navigate' },
		});
		expect(response.status, method).toBe(405);
		expect(response.headers.get('Allow')).toBe('POST');
	}
});

test('an origin that is no web address is refused', async () => {
	const { body } = legacy('tools/list');
	for (const Origin of ['null', 'nonsense', 'file:///etc']) {
		expect((await post(body, { Origin })).status, Origin).toBe(403);
	}
	expect((await post(body, { Origin: 'https://claude.ai' })).status).toBe(200);
});

test('a body that makes no sense is refused', async () => {
	const broken = await post('{');
	expect(broken.status).toBe(400);
	expect((await json(broken)).error.code).toBe(-32700);
	const { body } = legacy('tools/list');
	const wrong = [[body], [], 1, null, {}, { ...body, jsonrpc: '1.0' }, { ...body, method: 1 }];
	for (const value of [...wrong, { ...body, id: {} }, { ...body, id: null }]) {
		const response = await post(value);
		expect(response.status, JSON.stringify(value)).toBe(400);
		expect((await json(response)).error.code).toBe(-32600);
	}
	expect((await post({ ...body, padding: 'x'.repeat(70_000) })).status).toBe(413);
});

test('nothing is kept by a cache', async () => {
	const { body } = legacy('tools/list');
	for (const response of [await post(body), await post(body, {}, null), await post('{')]) {
		expect(response.headers.get('Cache-Control')).toBe('no-store');
	}
});

test('a notification is accepted without an answer', async () => {
	const response = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
	expect(response.status).toBe(202);
	expect(await response.text()).toBe('');
});

test('the earlier versions open with a handshake', async () => {
	const open = async (protocolVersion: string) => {
		const params = { protocolVersion, capabilities: {}, clientInfo: { name: 't', version: '1' } };
		const response = await send(legacy('initialize', params, null));
		expect(response.status).toBe(200);
		expect(response.headers.get('Mcp-Session-Id')).toBeNull();
		return (await json(response)).result;
	};
	for (const version of LEGACY) {
		expect(await open(version)).toMatchObject({
			protocolVersion: version,
			capabilities: { tools: {} },
			serverInfo: { name: 'gymdrn', version: expect.any(String) },
			instructions: expect.any(String),
		});
	}
	expect((await open('2024-11-05')).protocolVersion).toBe('2025-11-25');
});

test('the earlier versions list and call the tools, with or without the version header', async () => {
	for (const version of [...LEGACY, null]) {
		const list = await send(legacy('tools/list', {}, version));
		expect(list.status).toBe(200);
		const { id, result } = await json(list);
		expect(id).toBe(1);
		expect(result.tools).toHaveLength(7);
		expect(result).not.toHaveProperty('resultType');
		const call = legacy('tools/call', { name: 'list_routines', arguments: {} }, version);
		expect((await json(await send(call))).result.content[0].type).toBe('text');
	}
	expect((await json(await send(legacy('ping')))).result).toEqual({});
	const unknown = await send(legacy('resources/list'));
	expect(unknown.status).toBe(200);
	expect((await json(unknown)).error.code).toBe(-32601);
});

test('the current version needs no handshake', async () => {
	const about = { 'io.modelcontextprotocol/serverInfo': { name: 'gymdrn' } };
	const discover = await json(await send(modern('server/discover')));
	expect(discover.result).toMatchObject({
		resultType: 'complete',
		supportedVersions: SUPPORTED,
		capabilities: { tools: {} },
		instructions: expect.any(String),
		ttlMs: 3_600_000,
		cacheScope: 'public',
		_meta: about,
	});
	const list = await json(await send(modern('tools/list')));
	expect(list.result).toMatchObject({
		resultType: 'complete',
		ttlMs: 3_600_000,
		cacheScope: 'public',
		_meta: about,
	});
	expect(list.result.tools).toHaveLength(7);
	const call = await send(modern('tools/call', { name: 'list_routines', arguments: {} }));
	expect(call.status).toBe(200);
	expect((await json(call)).result).toMatchObject({ resultType: 'complete', _meta: about });
	const unknown = await send(modern('initialize'));
	expect(unknown.status).toBe(404);
	expect((await json(unknown)).error.code).toBe(-32601);
});

test('headers that disagree with the body are refused', async () => {
	const { body, headers } = modern('tools/call', { name: 'list_routines', arguments: {} });
	const without = (name: string) =>
		Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name));
	const wrong: [unknown, Record<string, string>][] = [
		[body, without('MCP-Protocol-Version')],
		[body, { ...headers, 'MCP-Protocol-Version': '2025-11-25' }],
		[body, without('Mcp-Method')],
		[body, { ...headers, 'Mcp-Method': 'tools/list' }],
		[body, without('Mcp-Name')],
		[body, { ...headers, 'Mcp-Name': 'get_routine' }],
		[legacy('tools/list').body, { ...headers, 'Mcp-Method': 'tools/list' }],
	];
	for (const [sent, given] of wrong) {
		const response = await post(sent, given);
		expect(response.status, JSON.stringify(given)).toBe(400);
		expect((await json(response)).error.code).toBe(-32020);
	}
});

test('the current version asks for what its specification asks for', async () => {
	const version = 'io.modelcontextprotocol/protocolVersion';
	const capabilities = 'io.modelcontextprotocol/clientCapabilities';
	const { body, headers } = modern('tools/list');
	const meta = body.params._meta as Record<string, unknown>;
	const { [capabilities]: _, ...without } = meta;
	for (const wrong of [
		without,
		{ ...meta, [capabilities]: null },
		{ ...meta, [capabilities]: 'tools' },
		{ ...meta, [version]: 20260728 },
		{ ...meta, [version]: [MODERN] },
	]) {
		const response = await post({ ...body, params: { _meta: wrong } }, headers);
		expect(response.status, JSON.stringify(wrong)).toBe(400);
		expect((await json(response)).error.code, JSON.stringify(wrong)).toBe(-32602);
	}
	const { 'io.modelcontextprotocol/clientInfo': __, ...unnamed } = meta;
	expect((await post({ ...body, params: { _meta: unnamed } }, headers)).status).toBe(200);
});

test('a version nobody knows gets the list of the known ones', async () => {
	for (const request of [
		modern('tools/list', {}, '2030-01-01'),
		legacy('tools/list', {}, '2024-11-05'),
	]) {
		const response = await send(request);
		expect(response.status).toBe(400);
		const { error } = await json(response);
		expect(error.code).toBe(-32022);
		expect(error.data).toEqual({
			supported: SUPPORTED,
			requested: request.headers['MCP-Protocol-Version'],
		});
	}
});

test('every tool says what it does, and only two say they write', async () => {
	const { result } = await json(await send(legacy('tools/list')));
	expect(result.tools.map(({ name }: { name: string }) => name).sort()).toEqual([
		'create_routine',
		'exercise_progress',
		'get_routine',
		'list_routines',
		'list_workouts',
		'search_exercises',
		'update_routine',
	]);
	const writes = ['create_routine', 'update_routine'];
	for (const tool of result.tools) {
		expect(tool).toMatchObject({
			title: expect.any(String),
			description: expect.any(String),
			inputSchema: { type: 'object', additionalProperties: false },
			annotations: { readOnlyHint: !writes.includes(tool.name) },
		});
	}
});

test('an unknown tool is an error of the request', async () => {
	for (const name of ['delete_everything', 'constructor', 'toString', undefined, 1]) {
		const response = await send(legacy('tools/call', { name, arguments: {} }));
		expect(response.status).toBe(200);
		expect((await json(response)).error.code, String(name)).toBe(-32602);
	}
	const response = await send(modern('tools/call', { name: 'delete_everything', arguments: {} }));
	expect(response.status).toBe(200);
	expect((await json(response)).error.code).toBe(-32602);
});

test('wrong arguments are an answer of the tool, also in the current version', async () => {
	const response = await send(modern('tools/call', { name: 'get_routine', arguments: {} }));
	expect(response.status).toBe(200);
	expect((await json(response)).result).toMatchObject({ resultType: 'complete', isError: true });
});

// The specification lets a client send any header value this way.
test('the name of the tool can come encoded in its header', async () => {
	const { body, headers } = modern('tools/call', { name: 'list_routines', arguments: {} });
	const named = (value: string) => ({ ...headers, 'Mcp-Name': `=?base64?${value}?=` });
	expect((await post(body, named(btoa('list_routines')))).status).toBe(200);
	for (const value of [btoa('get_routine'), '%%%', '']) {
		const response = await post(body, named(value));
		expect(response.status, value).toBe(400);
		expect((await json(response)).error.code).toBe(-32020);
	}
});

test('a failure on our side says nothing about it', async () => {
	const { DB } = server.env;
	server.env.DB = {
		prepare: (sql: string) => {
			if (sql.includes('records')) throw new Error('secret detail');
			return DB.prepare(sql);
		},
		batch: () => {
			throw new Error('secret detail');
		},
	} as unknown as D1Database;
	try {
		const response = await send(legacy('tools/call', { name: 'list_routines', arguments: {} }));
		expect(response.status).toBe(500);
		const text = await response.text();
		expect(JSON.parse(text).error.code).toBe(-32603);
		expect(text).not.toContain('secret');
	} finally {
		server.env.DB = DB;
	}
});
