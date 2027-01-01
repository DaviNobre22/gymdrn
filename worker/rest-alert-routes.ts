import type { Hono } from 'hono';
import {
	type AppContext,
	apiError,
	type Env,
	isPlainObject,
	limitBody,
	readJson,
	requireSession,
	SMALL_BODY_BYTES,
} from './accounts';
import { askRestAlert } from './rest-alert';

const MAX_REST_MS = 3_600_000;
const MAX_ENDPOINT = 2048;

/** The server only ever sends to these, whatever address a phone gives. */
const PUSH_HOSTS = [
	/^fcm\.googleapis\.com$/,
	/^([a-z0-9-]+\.)*push\.apple\.com$/,
	/^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
	/^([a-z0-9-]+\.)+notify\.windows\.com$/,
];

function parseEndpoint(raw: unknown): string | null {
	if (!isPlainObject(raw)) return null;
	const { endpoint } = raw;
	if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT) return null;
	const url = URL.parse(endpoint);
	if (url?.protocol !== 'https:' || url.port || url.username || url.password) return null;
	return PUSH_HOSTS.some((host) => host.test(url.hostname)) ? url.href : null;
}

function parseRest(raw: unknown): { inMs: number | null; order: number } | null {
	if (!isPlainObject(raw)) return null;
	const { inMs, order } = raw;
	if (typeof order !== 'number' || !Number.isFinite(order)) return null;
	if (inMs === null) return { inMs, order };
	if (typeof inMs !== 'number' || !(inMs >= 0 && inMs <= MAX_REST_MS)) return null;
	return { inMs, order };
}

async function getKey(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const answer = await askRestAlert(c.env, session.id, { do: 'key' });
	return c.json((await answer.json()) as { key: string });
}

async function register(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const body = await readJson(c);
	const endpoint = body.ok ? parseEndpoint(body.value) : null;
	if (!endpoint) return apiError(c, 'invalid', 400);
	await askRestAlert(c.env, session.id, {
		do: 'register',
		endpoint,
		sender: new URL(c.req.url).origin,
	});
	return c.body(null, 204);
}

async function setRest(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const body = await readJson(c);
	const rest = body.ok ? parseRest(body.value) : null;
	if (!rest) return apiError(c, 'invalid', 400);
	const answer = await askRestAlert(c.env, session.id, { do: 'set', ...rest });
	return answer.status === 404 ? apiError(c, 'missing', 404) : c.body(null, 204);
}

async function forget(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	await askRestAlert(c.env, session.id, { do: 'forget' });
	return c.body(null, 204);
}

export function registerRestAlertRoutes(app: Hono<{ Bindings: Env }>): void {
	app.get('/api/rest-alert/key', getKey);
	app.put('/api/rest-alert/phone', limitBody(SMALL_BODY_BYTES), register);
	app.delete('/api/rest-alert/phone', forget);
	app.put('/api/rest-alert', limitBody(SMALL_BODY_BYTES), setRest);
}
