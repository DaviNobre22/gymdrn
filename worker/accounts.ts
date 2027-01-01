import { and, asc, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type {
	Account,
	ApiError,
	ConnectedAgent,
	NewCode,
	Person,
	Phone,
	SignInRequest,
} from '../src/lib/sync/protocol';
import { CODE_TTL_MS, hashCode, newCode, sha256Hex } from './codes';
import { forgetRestAlert } from './rest-alert';
import * as schema from './schema';

export type Env = { ASSETS: Fetcher; DB: D1Database; REST_ALERTS: DurableObjectNamespace };
export type AppContext = Context<{ Bindings: Env }>;

export interface Session {
	id: string;
	userId: string;
	name: string;
	isOwner: boolean;
	lastSeenAt: number;
}

export const LAST_SEEN_INTERVAL_MS = 60 * 60 * 1000;
export const IDLE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const SMALL_BODY_BYTES = 10 * 1024;
const MAX_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const apiError = (
	c: AppContext,
	error: ApiError,
	status: 400 | 401 | 403 | 404 | 409 | 413 | 429,
) => c.json({ error }, status);

export const limitBody = (maxSize: number) =>
	bodyLimit({
		maxSize,
		onError: (c) => apiError(c, 'too-large', 413),
	});

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readJson(
	c: AppContext,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
	try {
		return { ok: true, value: await c.req.json() };
	} catch {
		return { ok: false };
	}
}

export function readToken(header: string | undefined): string | null {
	if (!header) return null;
	const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
	return match?.[1] ?? null;
}

export async function requireSession(c: AppContext): Promise<Session | Response> {
	const token = readToken(c.req.header('Authorization'));
	if (!token) return apiError(c, 'session', 401);
	const tokenHash = await sha256Hex(token);
	const db = drizzle(c.env.DB, { schema });
	const [row] = await db
		.select({
			id: schema.sessions.id,
			userId: schema.sessions.userId,
			lastSeenAt: schema.sessions.lastSeenAt,
			name: schema.users.name,
			isOwner: schema.users.isOwner,
		})
		.from(schema.sessions)
		.innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
		.where(eq(schema.sessions.tokenHash, tokenHash));
	if (!row) return apiError(c, 'session', 401);
	return row;
}

function requireOwner(session: Session | Response, c: AppContext): Session | Response {
	if (session instanceof Response) return session;
	if (!session.isOwner) return apiError(c, 'forbidden', 403);
	return session;
}

/** The two IPv6 groups that hold an IPv4 address. */
function ipv4Groups(address: string): string | null {
	const octets = address.split('.').map(Number);
	if (octets.length !== 4) return null;
	if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
	const [a = 0, b = 0, c = 0, d = 0] = octets;
	return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
}

function expandIpv6(address: string): string[] | null {
	let cleaned = address.toLowerCase();
	const zone = cleaned.indexOf('%');
	if (zone !== -1) cleaned = cleaned.slice(0, zone);
	const lastColon = cleaned.lastIndexOf(':');
	if (lastColon !== -1 && cleaned.includes('.')) {
		const groups = ipv4Groups(cleaned.slice(lastColon + 1));
		if (groups === null) return null;
		cleaned = `${cleaned.slice(0, lastColon + 1)}${groups}`;
	}
	const halves = cleaned.split('::');
	if (halves.length > 2) return null;
	const left = halves[0] ? halves[0].split(':') : [];
	const right = halves[1] ? halves[1].split(':') : [];
	if (halves.length === 1) return left.length === 8 ? left : null;
	const missing = 8 - left.length - right.length;
	if (missing < 0) return null;
	return [...left, ...Array<string>(missing).fill('0'), ...right];
}

export function addressKey(raw: string | undefined): string {
	const value = raw?.trim();
	if (!value) return 'unknown';
	if (!value.includes(':')) return value;
	const groups = expandIpv6(value);
	if (!groups) return value.toLowerCase();
	return `${groups
		.slice(0, 4)
		.map((group) => group.padStart(4, '0'))
		.join(':')}::/64`;
}

function parseSignIn(raw: unknown): SignInRequest | null {
	if (!isPlainObject(raw)) return null;
	const code = raw.code;
	const token = raw.token;
	const phone = raw.phone;
	const userId = raw.userId;
	if (typeof code !== 'string' || code.trim().length === 0 || code.length > 100) return null;
	if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
	if (typeof phone !== 'string' || phone.trim().length === 0 || phone.length > 100) return null;
	if (
		userId !== undefined &&
		(typeof userId !== 'string' || userId.length === 0 || userId.length > 100)
	) {
		return null;
	}
	return { code, token, phone: phone.trim(), userId };
}

type AttemptResult = { allowed: true } | { allowed: false; retryAfter: number };

function retryAfterSeconds(resetsAt: number, now: number): number {
	return Math.max(1, Math.ceil((resetsAt - now) / 1000));
}

export async function countAttempt(
	env: Env,
	key: string,
	now: number,
	maxAttempts = MAX_ATTEMPTS,
): Promise<AttemptResult> {
	const db = drizzle(env.DB, { schema });
	const resetsAt = now + ATTEMPT_WINDOW_MS;
	// setWhere prevents any write once the address is blocked in the current window.
	const rows = await db
		.insert(schema.attempts)
		.values({ key, count: 1, resetsAt })
		.onConflictDoUpdate({
			target: schema.attempts.key,
			set: {
				count: sql`CASE WHEN ${schema.attempts.resetsAt} <= ${now} THEN 1 ELSE ${schema.attempts.count} + 1 END`,
				resetsAt: sql`CASE WHEN ${schema.attempts.resetsAt} <= ${now} THEN ${resetsAt} ELSE ${schema.attempts.resetsAt} END`,
			},
			setWhere: sql`${schema.attempts.resetsAt} <= ${now} OR ${schema.attempts.count} < ${maxAttempts}`,
		})
		.returning({ count: schema.attempts.count, resetsAt: schema.attempts.resetsAt });

	if (rows.length === 0) {
		const [existing] = await db
			.select({ resetsAt: schema.attempts.resetsAt })
			.from(schema.attempts)
			.where(eq(schema.attempts.key, key));
		return {
			allowed: false,
			retryAfter: retryAfterSeconds(existing?.resetsAt ?? resetsAt, now),
		};
	}

	await db.delete(schema.attempts).where(lte(schema.attempts.resetsAt, now));
	return { allowed: true };
}

export async function countAttemptPair(
	env: Env,
	first: { key: string; maxAttempts: number },
	second: { key: string; maxAttempts: number },
	now: number,
): Promise<AttemptResult> {
	// Shared fixed windows keep an address from resetting before the global window does. Requests can
	// be counted out of order, so the second also follows a window of the first that is already newer.
	const resetsAt = (Math.floor(now / ATTEMPT_WINDOW_MS) + 1) * ATTEMPT_WINDOW_MS;
	const result = await env.DB.prepare(
		`INSERT INTO attempts (key, count, resets_at)
		 SELECT ?, 1, ?
		 WHERE NOT EXISTS (SELECT 1 FROM attempts WHERE key = ? AND resets_at > ? AND count >= ?)
		   AND NOT EXISTS (SELECT 1 FROM attempts WHERE key = ? AND resets_at > ? AND count >= ?)
		 UNION
		 SELECT ?, 1, MAX(?, COALESCE((SELECT resets_at FROM attempts WHERE key = ?), 0))
		 WHERE NOT EXISTS (SELECT 1 FROM attempts WHERE key = ? AND resets_at > ? AND count >= ?)
		   AND NOT EXISTS (SELECT 1 FROM attempts WHERE key = ? AND resets_at > ? AND count >= ?)
		 ON CONFLICT(key) DO UPDATE SET
		   count = CASE WHEN resets_at <= ? THEN 1 ELSE count + 1 END,
		   resets_at = MAX(resets_at, excluded.resets_at)`,
	)
		.bind(
			first.key,
			resetsAt,
			first.key,
			now,
			first.maxAttempts,
			second.key,
			now,
			second.maxAttempts,
			second.key,
			resetsAt,
			first.key,
			first.key,
			now,
			first.maxAttempts,
			second.key,
			now,
			second.maxAttempts,
			now,
		)
		.run();

	if ((result.meta.changes ?? 0) === 0) {
		const { results } = await env.DB.prepare(
			'SELECT key, count, resets_at FROM attempts WHERE key IN (?, ?)',
		)
			.bind(first.key, second.key)
			.all<{ key: string; count: number; resets_at: number }>();
		let retryAfter = 0;
		for (const limit of [first, second]) {
			const row = results.find((entry) => entry.key === limit.key);
			if (row && row.resets_at > now && row.count >= limit.maxAttempts) {
				retryAfter = Math.max(retryAfter, retryAfterSeconds(row.resets_at, now));
			}
		}
		return { allowed: false, retryAfter: retryAfter || retryAfterSeconds(resetsAt, now) };
	}

	await env.DB.prepare('DELETE FROM attempts WHERE resets_at <= ?').bind(now).run();
	return { allowed: true };
}

async function matchingRepeat(
	env: Env,
	inviteSessionId: string | null,
	userId: string,
	tokenHash: string,
): Promise<boolean> {
	if (!inviteSessionId) return false;
	const db = drizzle(env.DB, { schema });
	const [session] = await db
		.select({ id: schema.sessions.id })
		.from(schema.sessions)
		.where(
			and(
				eq(schema.sessions.id, inviteSessionId),
				eq(schema.sessions.userId, userId),
				eq(schema.sessions.tokenHash, tokenHash),
			),
		);
	return Boolean(session);
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
async function signIn(c: AppContext): Promise<Response> {
	const parsedJson = await readJson(c);
	if (!parsedJson.ok) return apiError(c, 'invalid', 400);
	const body = parseSignIn(parsedJson.value);
	if (!body) return apiError(c, 'invalid', 400);

	const now = Date.now();
	const codeHash = await hashCode(body.code);
	if (!codeHash) return apiError(c, 'code', 401);
	const tokenHash = await sha256Hex(body.token);

	const db = drizzle(c.env.DB, { schema });
	const [invite] = await db
		.select({
			userId: schema.invites.userId,
			expiresAt: schema.invites.expiresAt,
			usedAt: schema.invites.usedAt,
			sessionId: schema.invites.sessionId,
			name: schema.users.name,
			isOwner: schema.users.isOwner,
		})
		.from(schema.invites)
		.innerJoin(schema.users, eq(schema.users.id, schema.invites.userId))
		.where(eq(schema.invites.codeHash, codeHash));

	if (!invite) return apiError(c, 'code', 401);

	const account: Account = {
		userId: invite.userId,
		name: invite.name,
		isOwner: invite.isOwner,
	};

	if (invite.usedAt !== null) {
		const isRepeat = await matchingRepeat(c.env, invite.sessionId, invite.userId, tokenHash);
		if (!isRepeat) return apiError(c, 'code', 401);
		if (body.userId !== undefined && body.userId !== invite.userId) {
			return apiError(c, 'other-account', 409);
		}
		return c.json(account);
	}

	if (invite.expiresAt <= now) return apiError(c, 'code', 401);
	if (body.userId !== undefined && body.userId !== invite.userId) {
		return apiError(c, 'other-account', 409);
	}

	const sessionId = crypto.randomUUID();
	const claim = c.env.DB.prepare(
		`UPDATE invites SET used_at = ?, session_id = ?
		 WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
	).bind(now, sessionId, codeHash, now);
	// Insert only if this request won the claim above.
	const createSession = c.env.DB.prepare(
		`INSERT INTO sessions (id, token_hash, user_id, phone, created_at, last_seen_at)
		 SELECT ?, ?, ?, ?, ?, ?
		 WHERE EXISTS (SELECT 1 FROM invites WHERE code_hash = ? AND session_id = ? AND user_id = ?)`,
	).bind(
		sessionId,
		tokenHash,
		invite.userId,
		body.phone,
		now,
		now,
		codeHash,
		sessionId,
		invite.userId,
	);

	let claimResult: D1Result | undefined;
	try {
		[claimResult] = await c.env.DB.batch([claim, createSession]);
	} catch (err) {
		const [existingToken] = await db
			.select({ id: schema.sessions.id })
			.from(schema.sessions)
			.where(
				and(eq(schema.sessions.tokenHash, tokenHash), eq(schema.sessions.userId, invite.userId)),
			);
		if (existingToken) return apiError(c, 'invalid', 400);
		throw err;
	}

	if ((claimResult?.meta.changes ?? 0) === 1) return c.json(account);

	const [latest] = await db
		.select({ sessionId: schema.invites.sessionId })
		.from(schema.invites)
		.where(eq(schema.invites.codeHash, codeHash));
	if (latest && (await matchingRepeat(c.env, latest.sessionId, invite.userId, tokenHash))) {
		return c.json(account);
	}
	return apiError(c, 'code', 401);
}

async function signOut(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const db = drizzle(c.env.DB, { schema });
	await db
		.delete(schema.sessions)
		.where(and(eq(schema.sessions.id, session.id), eq(schema.sessions.userId, session.userId)));
	await forgetRestAlert(c.env, session.id);
	return c.body(null, 204);
}

async function listPeople(c: AppContext): Promise<Response> {
	const session = requireOwner(await requireSession(c), c);
	if (session instanceof Response) return session;
	const now = Date.now();
	const cutoff = now - IDLE_TTL_MS;
	const db = drizzle(c.env.DB, { schema });
	const [userRows, sessionRows, agentRows, inviteRows] = await db.batch([
		db
			.select({
				id: schema.users.id,
				name: schema.users.name,
				isOwner: schema.users.isOwner,
			})
			.from(schema.users)
			.orderBy(asc(schema.users.createdAt), asc(schema.users.id)),
		db
			.select({
				id: schema.sessions.id,
				userId: schema.sessions.userId,
				phone: schema.sessions.phone,
				createdAt: schema.sessions.createdAt,
				lastSeenAt: schema.sessions.lastSeenAt,
			})
			.from(schema.sessions)
			.orderBy(asc(schema.sessions.createdAt), asc(schema.sessions.id)),
		db
			.select({
				id: schema.agents.id,
				userId: schema.agents.userId,
				name: schema.agents.name,
				createdAt: schema.agents.createdAt,
				lastSeenAt: schema.agents.lastSeenAt,
			})
			.from(schema.agents)
			.where(gt(schema.agents.lastSeenAt, cutoff))
			.orderBy(asc(schema.agents.createdAt), asc(schema.agents.id)),
		db
			.select({
				userId: schema.invites.userId,
				expiresAt: schema.invites.expiresAt,
			})
			.from(schema.invites)
			.where(and(isNull(schema.invites.usedAt), gt(schema.invites.expiresAt, now))),
	]);

	const phonesByUser = new Map<string, Phone[]>();
	for (const row of sessionRows) {
		const list = phonesByUser.get(row.userId) ?? [];
		list.push({
			id: row.id,
			phone: row.phone,
			createdAt: row.createdAt,
			lastSeenAt: row.lastSeenAt,
			current: row.id === session.id,
		});
		phonesByUser.set(row.userId, list);
	}

	const agentsByUser = new Map<string, ConnectedAgent[]>();
	for (const row of agentRows) {
		const list = agentsByUser.get(row.userId) ?? [];
		list.push({
			id: row.id,
			name: row.name,
			createdAt: row.createdAt,
			lastSeenAt: row.lastSeenAt,
		});
		agentsByUser.set(row.userId, list);
	}

	const expiryByUser = new Map<string, number>();
	for (const row of inviteRows) {
		const prev = expiryByUser.get(row.userId);
		if (prev === undefined || row.expiresAt > prev) expiryByUser.set(row.userId, row.expiresAt);
	}

	const people: Person[] = userRows.map((user) => ({
		id: user.id,
		name: user.name,
		isOwner: user.isOwner,
		phones: phonesByUser.get(user.id) ?? [],
		agents: agentsByUser.get(user.id) ?? [],
		codeExpiresAt: expiryByUser.get(user.id) ?? null,
	}));
	return c.json(people);
}

async function createPerson(c: AppContext): Promise<Response> {
	const session = requireOwner(await requireSession(c), c);
	if (session instanceof Response) return session;
	const parsedJson = await readJson(c);
	if (!parsedJson.ok || !isPlainObject(parsedJson.value)) return apiError(c, 'invalid', 400);
	const { id, name } = parsedJson.value;
	if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return apiError(c, 'invalid', 400);
	if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100) {
		return apiError(c, 'invalid', 400);
	}

	const { code, codeHash } = await newCode();
	const now = Date.now();
	const expiresAt = now + CODE_TTL_MS;
	const db = drizzle(c.env.DB, { schema });
	await db.batch([
		db
			.insert(schema.users)
			.values({ id, name: name.trim(), isOwner: false, rev: 0, createdAt: now })
			.onConflictDoNothing({ target: schema.users.id }),
		db
			.delete(schema.invites)
			.where(and(eq(schema.invites.userId, id), isNull(schema.invites.usedAt))),
		db.insert(schema.invites).values({
			codeHash,
			userId: id,
			createdAt: now,
			expiresAt,
			usedAt: null,
			sessionId: null,
		}),
	]);
	const response: NewCode = { code, expiresAt };
	return c.json(response);
}

async function createCode(c: AppContext): Promise<Response> {
	const session = requireOwner(await requireSession(c), c);
	if (session instanceof Response) return session;
	const userId = c.req.param('id');
	if (!userId || userId.length > 100) return apiError(c, 'missing', 404);

	const { code, codeHash } = await newCode();
	const now = Date.now();
	const expiresAt = now + CODE_TTL_MS;

	const [, insertResult] = await c.env.DB.batch([
		c.env.DB.prepare('DELETE FROM invites WHERE user_id = ? AND used_at IS NULL').bind(userId),
		c.env.DB.prepare(
			`INSERT INTO invites (code_hash, user_id, created_at, expires_at, used_at, session_id)
			 SELECT ?, id, ?, ?, NULL, NULL FROM users WHERE id = ?`,
		).bind(codeHash, now, expiresAt, userId),
	]);

	if ((insertResult?.meta.changes ?? 0) === 0) return apiError(c, 'missing', 404);
	const response: NewCode = { code, expiresAt };
	return c.json(response);
}

async function deletePhone(c: AppContext): Promise<Response> {
	const session = requireOwner(await requireSession(c), c);
	if (session instanceof Response) return session;
	const phoneId = c.req.param('id');
	if (!phoneId) return c.body(null, 204);
	const db = drizzle(c.env.DB, { schema });
	// Owner ends sessions across accounts; requireOwner checked above.
	await db.delete(schema.sessions).where(eq(schema.sessions.id, phoneId));
	await forgetRestAlert(c.env, phoneId);
	return c.body(null, 204);
}

export function registerAccountRoutes(app: Hono<{ Bindings: Env }>): void {
	app.post('/api/sign-in', limitBody(SMALL_BODY_BYTES), signIn);
	app.delete('/api/session', signOut);
	app.get('/api/people', listPeople);
	app.post('/api/people', limitBody(SMALL_BODY_BYTES), createPerson);
	app.post('/api/people/:id/codes', limitBody(SMALL_BODY_BYTES), createCode);
	app.delete('/api/phones/:id', deletePhone);
}
