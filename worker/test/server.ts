import { getPlatformProxy } from 'wrangler';
import type {
	Account,
	NewCode,
	SyncDocument,
	SyncRequest,
	SyncResponse,
} from '../../src/lib/sync/protocol';
import { ownerCode, sha256Hex } from '../codes';
import app from '../index';
import type { Agent } from './agent';
import { fakeRestAlerts } from './phones';

declare global {
	interface ImportMeta {
		glob<T>(pattern: string, options: object): Record<string, T>;
	}
}

type Env = { ASSETS: Fetcher; DB: D1Database; REST_ALERTS: DurableObjectNamespace };

interface Call {
	token?: string;
	/** Sent as JSON, or as it is when it is text. */
	body?: unknown;
	address?: string;
}

const migrations = import.meta.glob<string>('../migrations/*.sql', {
	query: '?raw',
	import: 'default',
	eager: true,
});

/** The real API on a real, empty, local D1 database made by the migrations. */
export async function startServer() {
	const proxy = await getPlatformProxy<Env>({ persist: false });
	const { DB } = proxy.env;
	for (const name of Object.keys(migrations).sort()) {
		for (const statement of (migrations[name] ?? '').split('--> statement-breakpoint')) {
			await DB.prepare(statement).run();
		}
	}
	const restAlerts = fakeRestAlerts();
	const env: Env = {
		DB,
		REST_ALERTS: restAlerts.namespace,
		ASSETS: { fetch: async () => new Response('shell') } as unknown as Fetcher,
	};
	/** What the server still does after its answer, or after the client hung up. */
	const waiting: Promise<unknown>[] = [];
	const ctx = {
		waitUntil: (promise: Promise<unknown>) => void waiting.push(promise),
		passThroughOnException: () => {},
	} as unknown as ExecutionContext;
	let addresses = 0;
	const nextAddress = () => `10.0.${addresses >> 8}.${addresses++ & 255}`;

	async function call(
		method: string,
		path: string,
		{ token, body, address = '192.0.2.1' }: Call = {},
	): Promise<Response> {
		const headers = new Headers({ 'CF-Connecting-IP': address });
		if (token) headers.set('Authorization', `Bearer ${token}`);
		if (body !== undefined) headers.set('Content-Type', 'application/json');
		return app.request(
			path,
			{ method, headers, body: typeof body === 'string' ? body : JSON.stringify(body) },
			env,
			ctx,
		);
	}

	/** What a phone uses as `fetch`. */
	async function fetchApi(path: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers as HeadersInit);
		headers.set('CF-Connecting-IP', nextAddress());
		return app.request(path, { ...init, headers }, env, ctx);
	}

	async function signIn(code: string, phone = 'iPhone') {
		const token = newToken();
		// Its own address, so that no test runs into the limit of tries by accident.
		const address = nextAddress();
		const response = await call('POST', '/api/sign-in', { body: { code, token, phone }, address });
		if (response.status !== 200) throw new Error(`Sign-in failed: ${response.status}`);
		return { token, ...((await response.json()) as Account) };
	}

	async function owner() {
		const { code, statements } = await ownerCode();
		for (const statement of statements) await DB.prepare(statement).run();
		return signIn(code);
	}

	/** A new person made by the owner, with the code for their first phone. */
	async function invite(ownerToken: string, name = 'Ana') {
		const id = crypto.randomUUID();
		const response = await call('POST', '/api/people', { token: ownerToken, body: { id, name } });
		if (response.status !== 200) throw new Error(`Invite failed: ${response.status}`);
		return { id, ...((await response.json()) as NewCode) };
	}

	async function newCode(ownerToken: string, userId: string): Promise<string> {
		const response = await call('POST', `/api/people/${userId}/codes`, { token: ownerToken });
		if (response.status !== 200) throw new Error(`New code failed: ${response.status}`);
		return ((await response.json()) as NewCode).code;
	}

	async function sync(token: string, documents: SyncDocument[] = [], cursor = 0) {
		const body: SyncRequest = { cursor, documents };
		const response = await call('POST', '/api/sync', { token, body });
		if (response.status !== 200) throw new Error(`Sync failed: ${response.status}`);
		return (await response.json()) as SyncResponse;
	}

	/** Straight in the database: the sign-in for agents is tested by itself. */
	async function connectAgent(userId: string, name = 'Claude', canWrite = false): Promise<Agent> {
		const id = crypto.randomUUID();
		const token = newToken();
		const now = Date.now();
		await DB.prepare(
			`INSERT INTO agents (id, user_id, name, token_hash, created_at, last_seen_at, can_write)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
			.bind(id, userId, name, await sha256Hex(token), now, now, canWrite ? 1 : 0)
			.run();
		return { id, token };
	}

	return {
		app,
		env,
		ctx,
		waiting,
		DB,
		restAlerts,
		call,
		fetchApi,
		signIn,
		owner,
		invite,
		newCode,
		sync,
		connectAgent,
		stop: () => proxy.dispose(),
	};
}

export type Server = Awaited<ReturnType<typeof startServer>>;

export function newToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}
