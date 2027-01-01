import { and, eq, or } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { Hono } from 'hono';
import {
	type AppContext,
	addressKey,
	countAttempt,
	countAttemptPair,
	type Env,
	IDLE_TTL_MS,
	limitBody,
	SMALL_BODY_BYTES,
} from './accounts';
import { sha256Hex } from './codes';
import { authorizePage, pageLang, tooManyPage, unknownAppPage } from './oauth-page';
import * as schema from './schema';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUEST_TTL_MS = 5 * MINUTE_MS;
const APPROVAL_TTL_MS = 10 * MINUTE_MS;
const CODE_TTL_MS = 2 * MINUTE_MS;
const ACCESS_TTL_MS = 60 * MINUTE_MS;
const ACCESS_TTL_SECONDS = ACCESS_TTL_MS / 1000;

const AUTHORIZE_MAX_ATTEMPTS = 10;
const AUTHORIZE_TOTAL_MAX_ATTEMPTS = 30;
const RENEW_MAX_ATTEMPTS = 20;
const MAX_STATE_LENGTH = 1000;
const MAX_NUMBER_RETRIES = 5;
const UINT32_NUMBER_LIMIT = 4_294_000_000;
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

const CLAUDE_CODE_CLIENT_ID = 'https://claude.ai/oauth/claude-code-client-metadata';
const CLAUDE_REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';
const CHATGPT_CLIENT_ID = 'https://chatgpt.com/oauth/client.json';
const CHATGPT_REDIRECT_URI = 'https://chatgpt.com/connector_platform_oauth_redirect';

const encoder = new TextEncoder();

type OAuthError = 'invalid_request' | 'unsupported_grant_type' | 'invalid_grant' | 'invalid_target';

function oauthError(error: OAuthError): Response {
	return new Response(JSON.stringify({ error }), {
		status: 400,
		headers: {
			'Content-Type': 'application/json; charset=UTF-8',
			'Cache-Control': 'no-store',
		},
	});
}

function noStoreJson(body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: {
			'Content-Type': 'application/json; charset=UTF-8',
			'Cache-Control': 'no-store',
		},
	});
}

function bytesToBase64Url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}

function makeSecret(): string {
	return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function makeRequestNumber(): string {
	const buf = new Uint32Array(1);
	while (true) {
		crypto.getRandomValues(buf);
		const value = buf[0] ?? 0;
		if (value < UINT32_NUMBER_LIMIT) {
			return String(value % 1_000_000).padStart(6, '0');
		}
	}
}

async function sha256Base64Url(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
	return bytesToBase64Url(new Uint8Array(digest));
}

async function hmacBase64Url(key: string, message: string): Promise<string> {
	const cryptoKey = await crypto.subtle.importKey(
		'raw',
		encoder.encode(key),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
	return bytesToBase64Url(new Uint8Array(signature));
}

async function deriveTokens(
	salt: string,
	oldRefreshToken: string,
): Promise<{ accessToken: string; refreshToken: string }> {
	const [accessToken, refreshToken] = await Promise.all([
		hmacBase64Url(salt, `access:${oldRefreshToken}`),
		hmacBase64Url(salt, `refresh:${oldRefreshToken}`),
	]);
	return { accessToken, refreshToken };
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

function stripQuery(value: string): string {
	const q = value.indexOf('?');
	const h = value.indexOf('#');
	let end = value.length;
	if (q !== -1 && q < end) end = q;
	if (h !== -1 && h < end) end = h;
	return value.slice(0, end).slice(0, 200);
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
export function knownApp(clientId: string, redirectUri: string): string | null {
	if (!clientId || !redirectUri) return null;

	if (clientId === CLAUDE_CODE_CLIENT_ID) {
		if (redirectUri.includes('?') || redirectUri.includes('#')) return null;
		let url: URL;
		try {
			url = new URL(redirectUri);
		} catch {
			return null;
		}
		if (
			url.protocol === 'http:' &&
			(url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
			url.pathname === '/callback' &&
			url.username === '' &&
			url.password === ''
		) {
			return 'Claude Code';
		}
		return null;
	}

	if (clientId === CHATGPT_CLIENT_ID) {
		return redirectUri === CHATGPT_REDIRECT_URI ? 'ChatGPT' : null;
	}

	if (redirectUri !== CLAUDE_REDIRECT_URI) return null;
	if (clientId.includes('?') || clientId.includes('#')) return null;
	if (!clientId.startsWith('https://claude.ai/')) return null;
	let url: URL;
	try {
		url = new URL(clientId);
	} catch {
		return null;
	}
	if (
		url.protocol === 'https:' &&
		url.host === 'claude.ai' &&
		url.username === '' &&
		url.password === ''
	) {
		return 'Claude';
	}
	return null;
}

function rawQueryOf(url: string): string {
	const q = url.indexOf('?');
	if (q === -1) return '';
	const h = url.indexOf('#', q);
	return h === -1 ? url.slice(q + 1) : url.slice(q + 1, h);
}

function singleParam(params: URLSearchParams, name: string): string | null | undefined {
	const values = params.getAll(name);
	if (values.length === 0) return null;
	if (values.length > 1) return undefined;
	return values[0] ?? null;
}

function readCookie(header: string | undefined, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(';')) {
		const eqIndex = part.indexOf('=');
		if (eqIndex === -1) continue;
		const key = part.slice(0, eqIndex).trim();
		if (key === name) {
			const value = part.slice(eqIndex + 1).trim();
			return value.length > 0 ? value : null;
		}
	}
	return null;
}

function redirectUrl(
	redirectUri: string,
	origin: string,
	state: string | null,
	extra: Record<string, string>,
): string {
	const url = new URL(redirectUri);
	for (const [key, value] of Object.entries(extra)) {
		url.searchParams.set(key, value);
	}
	if (state !== null) url.searchParams.set('state', state);
	url.searchParams.set('iss', origin);
	return url.toString();
}

function isUniqueNumberError(err: unknown): boolean {
	const message = err instanceof Error ? `${err.message} ${err.cause ?? ''}` : String(err);
	return message.includes('UNIQUE') && message.includes('number');
}

function tokenAnswer(accessToken: string, expiresIn: number, refreshToken: string): Response {
	return noStoreJson({
		access_token: accessToken,
		token_type: 'Bearer',
		expires_in: expiresIn,
		refresh_token: refreshToken,
	});
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
async function handleAuthorize(c: AppContext): Promise<Response> {
	const lang = pageLang(c.req.header('Accept-Language'));
	const origin = new URL(c.req.url).origin;
	const rawQuery = rawQueryOf(c.req.url);
	const params = new URLSearchParams(rawQuery);

	const clientId = singleParam(params, 'client_id');
	const redirectUri = singleParam(params, 'redirect_uri');
	const appName =
		typeof clientId === 'string' && typeof redirectUri === 'string'
			? knownApp(clientId, redirectUri)
			: null;

	if (!appName || typeof clientId !== 'string' || typeof redirectUri !== 'string') {
		console.warn('Refused OAuth app', {
			client_id: stripQuery(typeof clientId === 'string' ? clientId : ''),
			redirect_uri: stripQuery(typeof redirectUri === 'string' ? redirectUri : ''),
		});
		return unknownAppPage(lang);
	}

	const stateParam = singleParam(params, 'state');
	const state = typeof stateParam === 'string' ? stateParam : null;
	const redirectError = (error: string) =>
		Response.redirect(redirectUrl(redirectUri, origin, state, { error }), 302);

	for (const key of new Set(params.keys())) {
		if (params.getAll(key).length > 1) return redirectError('invalid_request');
	}

	const responseType = params.get('response_type');
	if (responseType !== 'code') return redirectError('unsupported_response_type');

	const resource = params.get('resource');
	if (resource !== null && resource !== `${origin}/mcp`) return redirectError('invalid_target');

	const codeChallenge = params.get('code_challenge');
	const codeChallengeMethod = params.get('code_challenge_method');
	if (
		codeChallenge === null ||
		!CODE_CHALLENGE_PATTERN.test(codeChallenge) ||
		codeChallengeMethod !== 'S256' ||
		(state !== null && state.length > MAX_STATE_LENGTH)
	) {
		return redirectError('invalid_request');
	}

	const now = Date.now();
	const queryHash = await sha256Hex(rawQuery);
	const cookieName = `oauth_${queryHash.slice(0, 16)}`;
	const existingCookie = readCookie(c.req.header('Cookie'), cookieName);
	const db = drizzle(c.env.DB, { schema });

	if (existingCookie) {
		const browserHash = await sha256Hex(existingCookie);
		const [existing] = await db
			.select({
				number: schema.agentRequests.number,
				status: schema.agentRequests.status,
				expiresAt: schema.agentRequests.expiresAt,
				approvedAt: schema.agentRequests.approvedAt,
				queryHash: schema.agentRequests.queryHash,
			})
			.from(schema.agentRequests)
			.where(eq(schema.agentRequests.browserHash, browserHash));
		const stillWaiting = existing?.status === 'waiting' && existing.expiresAt > now;
		const stillApproved =
			existing?.status === 'approved' &&
			existing.approvedAt !== null &&
			existing.approvedAt + APPROVAL_TTL_MS > now;
		if (existing && existing.queryHash === queryHash && (stillWaiting || stillApproved)) {
			return authorizePage(lang, appName, existing.number, null);
		}
	}

	const limit = await countAttemptPair(
		c.env,
		{ key: 'oauth:all', maxAttempts: AUTHORIZE_TOTAL_MAX_ATTEMPTS },
		{
			key: `oauth:${addressKey(c.req.header('CF-Connecting-IP'))}`,
			maxAttempts: AUTHORIZE_MAX_ATTEMPTS,
		},
		now,
	);
	if (!limit.allowed) return tooManyPage(lang, limit.retryAfter);

	await c.env.DB.prepare('DELETE FROM agent_requests WHERE expires_at <= ?')
		.bind(now - DAY_MS)
		.run();

	const browserSecret = makeSecret();
	const browserHash = await sha256Hex(browserSecret);
	const id = crypto.randomUUID();
	const expiresAt = now + REQUEST_TTL_MS;

	for (let attempt = 0; attempt < MAX_NUMBER_RETRIES; attempt++) {
		const number = makeRequestNumber();
		try {
			await db.insert(schema.agentRequests).values({
				id,
				browserHash,
				queryHash,
				number,
				clientId,
				redirectUri,
				codeChallenge,
				state,
				userId: null,
				status: 'waiting',
				codeHash: null,
				codeExpiresAt: null,
				agentId: null,
				createdAt: now,
				expiresAt,
				approvedAt: null,
			});
			const setCookie = `${cookieName}=${browserSecret}; HttpOnly; Secure; SameSite=Lax; Path=/api/oauth; Max-Age=900`;
			return authorizePage(lang, appName, number, setCookie);
		} catch (err) {
			if (isUniqueNumberError(err) && attempt < MAX_NUMBER_RETRIES - 1) continue;
			throw err;
		}
	}

	throw new Error('Could not pick a unique request number');
}

async function authorizeRequest(c: AppContext) {
	const rawQuery = rawQueryOf(c.req.url);
	const queryHash = await sha256Hex(rawQuery);
	const cookieName = `oauth_${queryHash.slice(0, 16)}`;
	const secret = readCookie(c.req.header('Cookie'), cookieName);
	if (!secret) return null;
	const browserHash = await sha256Hex(secret);
	const db = drizzle(c.env.DB, { schema });
	const [row] = await db
		.select({
			id: schema.agentRequests.id,
			browserHash: schema.agentRequests.browserHash,
			queryHash: schema.agentRequests.queryHash,
			redirectUri: schema.agentRequests.redirectUri,
			state: schema.agentRequests.state,
			status: schema.agentRequests.status,
			expiresAt: schema.agentRequests.expiresAt,
			approvedAt: schema.agentRequests.approvedAt,
		})
		.from(schema.agentRequests)
		.where(eq(schema.agentRequests.browserHash, browserHash));
	if (!row || row.queryHash !== queryHash) return null;
	return row;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
async function handleAuthorizeStatus(c: AppContext): Promise<Response> {
	const origin = new URL(c.req.url).origin;
	const originHeader = c.req.header('Origin');
	if (originHeader !== undefined && originHeader !== origin) {
		return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
	}

	const row = await authorizeRequest(c);
	if (!row) return noStoreJson({ state: 'expired' });
	const now = Date.now();

	if (row.status === 'waiting') {
		return noStoreJson({ state: row.expiresAt > now ? 'waiting' : 'expired' });
	}

	if (row.status === 'refused' || row.status === 'cancelled') {
		const location = redirectUrl(row.redirectUri, origin, row.state, { error: 'access_denied' });
		return noStoreJson({ state: 'done', location });
	}

	if (row.status === 'approved') {
		if (row.approvedAt === null || row.approvedAt + APPROVAL_TTL_MS <= now) {
			return noStoreJson({ state: 'expired' });
		}
		const code = makeSecret();
		const codeHash = await sha256Hex(code);
		const codeExpiresAt = now + CODE_TTL_MS;
		const minApprovedAt = now - APPROVAL_TTL_MS;
		const result = await c.env.DB.prepare(
			`UPDATE agent_requests
			 SET code_hash = ?, code_expires_at = ?
			 WHERE browser_hash = ? AND status = 'approved' AND approved_at > ?`,
		)
			.bind(codeHash, codeExpiresAt, row.browserHash, minApprovedAt)
			.run();
		if ((result.meta.changes ?? 0) === 1) {
			const location = redirectUrl(row.redirectUri, origin, row.state, { code });
			return noStoreJson({ state: 'done', location });
		}
		const latest = await authorizeRequest(c);
		if (latest && (latest.status === 'refused' || latest.status === 'cancelled')) {
			const location = redirectUrl(latest.redirectUri, origin, latest.state, {
				error: 'access_denied',
			});
			return noStoreJson({ state: 'done', location });
		}
		return noStoreJson({ state: 'expired' });
	}

	return noStoreJson({ state: 'expired' });
}

async function handleAuthorizeCancel(c: AppContext): Promise<Response> {
	const origin = new URL(c.req.url).origin;
	const originHeader = c.req.header('Origin');
	if (originHeader !== undefined && originHeader !== origin) {
		return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
	}

	const row = await authorizeRequest(c);
	if (!row) return noStoreJson({ state: 'expired' });
	const now = Date.now();
	const denied = () =>
		noStoreJson({
			state: 'done',
			location: redirectUrl(row.redirectUri, origin, row.state, { error: 'access_denied' }),
		});

	if (row.status === 'refused' || row.status === 'cancelled') return denied();
	if (row.status === 'waiting' && row.expiresAt <= now) {
		return noStoreJson({ state: 'expired' });
	}
	if (
		row.status === 'approved' &&
		(row.approvedAt === null || row.approvedAt + APPROVAL_TTL_MS <= now)
	) {
		return noStoreJson({ state: 'expired' });
	}
	if (row.status === 'waiting' || row.status === 'approved') {
		const result = await c.env.DB.prepare(
			`UPDATE agent_requests
			 SET status = 'cancelled', code_hash = NULL, code_expires_at = NULL
			 WHERE browser_hash = ? AND status IN ('waiting', 'approved')`,
		)
			.bind(row.browserHash)
			.run();
		if ((result.meta.changes ?? 0) === 1) return denied();
	}

	return noStoreJson({ state: 'expired' });
}

async function exchangeCode(
	c: AppContext,
	params: URLSearchParams,
	now: number,
): Promise<Response> {
	const code = params.get('code');
	const clientId = params.get('client_id');
	const codeVerifier = params.get('code_verifier');
	const redirectUri = params.get('redirect_uri');
	if (!code || !clientId || !codeVerifier) return oauthError('invalid_request');
	if (!CODE_VERIFIER_PATTERN.test(codeVerifier)) return oauthError('invalid_request');

	const codeHash = await sha256Hex(code);
	const db = drizzle(c.env.DB, { schema });
	const [req] = await db
		.select({
			id: schema.agentRequests.id,
			clientId: schema.agentRequests.clientId,
			redirectUri: schema.agentRequests.redirectUri,
			codeChallenge: schema.agentRequests.codeChallenge,
			userId: schema.agentRequests.userId,
			status: schema.agentRequests.status,
			codeExpiresAt: schema.agentRequests.codeExpiresAt,
		})
		.from(schema.agentRequests)
		.where(eq(schema.agentRequests.codeHash, codeHash));

	if (
		req?.status !== 'approved' ||
		req.userId === null ||
		req.codeExpiresAt === null ||
		req.codeExpiresAt <= now ||
		req.clientId !== clientId ||
		(redirectUri !== null && req.redirectUri !== redirectUri)
	) {
		return oauthError('invalid_grant');
	}

	const expectedChallenge = await sha256Base64Url(codeVerifier);
	if (!timingSafeEqual(expectedChallenge, req.codeChallenge)) {
		return oauthError('invalid_grant');
	}

	const agentId = crypto.randomUUID();
	const accessToken = makeSecret();
	const refreshToken = makeSecret();
	const [accessHash, refreshHash] = await Promise.all([
		sha256Hex(accessToken),
		sha256Hex(refreshToken),
	]);
	const appName = knownApp(req.clientId, req.redirectUri) ?? 'Agent';

	const claim = c.env.DB.prepare(
		`UPDATE agent_requests
		 SET status = 'used', agent_id = ?
		 WHERE id = ? AND code_hash = ? AND status = 'approved' AND client_id = ? AND code_expires_at > ?`,
	).bind(agentId, req.id, codeHash, clientId, now);
	const createAgent = c.env.DB.prepare(
		`INSERT INTO agents (
			id, user_id, name, token_hash, created_at, last_seen_at,
			client_id, token_expires_at, refresh_hash, previous_refresh_hash, renew_salt, can_write
		)
		SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, can_write
		FROM agent_requests WHERE id = ? AND agent_id = ? AND user_id = ?`,
	).bind(
		agentId,
		req.userId,
		appName,
		accessHash,
		now,
		now,
		req.clientId,
		now + ACCESS_TTL_MS,
		refreshHash,
		req.id,
		agentId,
		req.userId,
	);

	const deleteIdle = c.env.DB.prepare(
		`DELETE FROM agents
		 WHERE user_id = ? AND last_seen_at <= ?
		   AND EXISTS (
		     SELECT 1 FROM agent_requests WHERE id = ? AND agent_id = ? AND user_id = ?
		   )`,
	).bind(req.userId, now - IDLE_TTL_MS, req.id, agentId, req.userId);

	const [claimResult] = await c.env.DB.batch([claim, createAgent, deleteIdle]);
	if ((claimResult?.meta.changes ?? 0) !== 1) return oauthError('invalid_grant');

	return tokenAnswer(accessToken, ACCESS_TTL_SECONDS, refreshToken);
}

interface AgentRow {
	id: string;
	userId: string;
	clientId: string | null;
	lastSeenAt: number;
	tokenExpiresAt: number | null;
	refreshHash: string | null;
	previousRefreshHash: string | null;
	renewSalt: string | null;
}

const agentColumns = {
	id: schema.agents.id,
	userId: schema.agents.userId,
	clientId: schema.agents.clientId,
	lastSeenAt: schema.agents.lastSeenAt,
	tokenExpiresAt: schema.agents.tokenExpiresAt,
	refreshHash: schema.agents.refreshHash,
	previousRefreshHash: schema.agents.previousRefreshHash,
	renewSalt: schema.agents.renewSalt,
};

async function latestOf(c: AppContext, agent: AgentRow): Promise<AgentRow | undefined> {
	const db = drizzle(c.env.DB, { schema });
	const [latest] = await db
		.select(agentColumns)
		.from(schema.agents)
		.where(and(eq(schema.agents.id, agent.id), eq(schema.agents.userId, agent.userId)));
	return latest;
}

async function limitRenewal(
	c: AppContext,
	agent: AgentRow,
	oldToken: string,
	clientId: string,
	now: number,
	cutoff: number,
): Promise<Response | null> {
	const limit = await countAttempt(c.env, `renew:${agent.userId}`, now, RENEW_MAX_ATTEMPTS);
	if (limit.allowed) return null;
	// The same request, sent twice, may have just got the last one.
	const latest = await latestOf(c, agent);
	const replay = latest && (await replayFromSalt(latest, oldToken, clientId, now, cutoff));
	if (replay) return replay;
	return new Response(JSON.stringify({ error: 'temporarily_unavailable' }), {
		status: 429,
		headers: {
			'Content-Type': 'application/json; charset=UTF-8',
			'Cache-Control': 'no-store',
			'Retry-After': String(limit.retryAfter),
		},
	});
}

async function replayFromSalt(
	agent: AgentRow,
	oldToken: string,
	clientId: string,
	now: number,
	cutoff: number,
): Promise<Response | null> {
	if (
		agent.clientId !== clientId ||
		agent.lastSeenAt <= cutoff ||
		agent.renewSalt === null ||
		agent.tokenExpiresAt === null ||
		agent.refreshHash === null
	) {
		return null;
	}
	const remainingMs = agent.tokenExpiresAt - now;
	if (remainingMs < MINUTE_MS) return null;
	const derived = await deriveTokens(agent.renewSalt, oldToken);
	const derivedHash = await sha256Hex(derived.refreshToken);
	if (!timingSafeEqual(derivedHash, agent.refreshHash)) return null;
	return tokenAnswer(derived.accessToken, Math.floor(remainingMs / 1000), derived.refreshToken);
}

async function answerFromPrevious(
	c: AppContext,
	agent: AgentRow,
	oldToken: string,
	oldHash: string,
	clientId: string,
	now: number,
	cutoff: number,
): Promise<Response> {
	if (
		agent.previousRefreshHash !== oldHash ||
		agent.clientId !== clientId ||
		agent.lastSeenAt <= cutoff ||
		agent.renewSalt === null ||
		agent.tokenExpiresAt === null
	) {
		return oauthError('invalid_grant');
	}

	const replay = await replayFromSalt(agent, oldToken, clientId, now, cutoff);
	if (replay) return replay;

	const refused = await limitRenewal(c, agent, oldToken, clientId, now, cutoff);
	if (refused) return refused;

	const newSalt = makeSecret();
	const { accessToken, refreshToken } = await deriveTokens(newSalt, oldToken);
	const [accessHash, refreshHash] = await Promise.all([
		sha256Hex(accessToken),
		sha256Hex(refreshToken),
	]);
	const update = await c.env.DB.prepare(
		`UPDATE agents
		 SET token_hash = ?, token_expires_at = ?, refresh_hash = ?, renew_salt = ?
		 WHERE id = ? AND user_id = ? AND previous_refresh_hash = ? AND renew_salt = ? AND last_seen_at > ?`,
	)
		.bind(
			accessHash,
			now + ACCESS_TTL_MS,
			refreshHash,
			newSalt,
			agent.id,
			agent.userId,
			oldHash,
			agent.renewSalt,
			cutoff,
		)
		.run();

	if ((update.meta.changes ?? 0) === 1) {
		return tokenAnswer(accessToken, ACCESS_TTL_SECONDS, refreshToken);
	}

	const latest = await latestOf(c, agent);
	if (!latest) return oauthError('invalid_grant');
	return (
		(await replayFromSalt(latest, oldToken, clientId, now, cutoff)) ?? oauthError('invalid_grant')
	);
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
async function renewToken(c: AppContext, params: URLSearchParams, now: number): Promise<Response> {
	const oldToken = params.get('refresh_token');
	const clientId = params.get('client_id');
	if (!oldToken || !clientId) return oauthError('invalid_request');

	const oldHash = await sha256Hex(oldToken);
	const cutoff = now - IDLE_TTL_MS;
	const db = drizzle(c.env.DB, { schema });

	const [agent] = await db
		.select(agentColumns)
		.from(schema.agents)
		.where(
			or(eq(schema.agents.refreshHash, oldHash), eq(schema.agents.previousRefreshHash, oldHash)),
		);
	if (!agent) return oauthError('invalid_grant');

	if (agent.refreshHash === oldHash) {
		if (agent.clientId !== clientId || agent.lastSeenAt <= cutoff) {
			return oauthError('invalid_grant');
		}
		const refused = await limitRenewal(c, agent, oldToken, clientId, now, cutoff);
		if (refused) return refused;
		const newSalt = makeSecret();
		const { accessToken, refreshToken } = await deriveTokens(newSalt, oldToken);
		const [accessHash, refreshHash] = await Promise.all([
			sha256Hex(accessToken),
			sha256Hex(refreshToken),
		]);
		const update = await c.env.DB.prepare(
			`UPDATE agents
			 SET token_hash = ?, token_expires_at = ?, refresh_hash = ?, previous_refresh_hash = ?, renew_salt = ?
			 WHERE id = ? AND user_id = ? AND refresh_hash = ? AND last_seen_at > ?`,
		)
			.bind(
				accessHash,
				now + ACCESS_TTL_MS,
				refreshHash,
				oldHash,
				newSalt,
				agent.id,
				agent.userId,
				oldHash,
				cutoff,
			)
			.run();

		if ((update.meta.changes ?? 0) === 1) {
			return tokenAnswer(accessToken, ACCESS_TTL_SECONDS, refreshToken);
		}

		// Lost the race: either another renewal won or the agent was ended.
		const latest = await latestOf(c, agent);
		if (!latest) return oauthError('invalid_grant');
		// The winner may already have used the new tokens, which clears previous_refresh_hash.
		const replay = await replayFromSalt(latest, oldToken, clientId, now, cutoff);
		if (replay) return replay;
		return answerFromPrevious(c, latest, oldToken, oldHash, clientId, now, cutoff);
	}

	return answerFromPrevious(c, agent, oldToken, oldHash, clientId, now, cutoff);
}

async function handleToken(c: AppContext): Promise<Response> {
	const contentType = c.req.header('Content-Type')?.toLowerCase() ?? '';
	if (!contentType.startsWith('application/x-www-form-urlencoded')) {
		return oauthError('invalid_request');
	}
	const body = await c.req.text();
	const params = new URLSearchParams(body);
	for (const key of new Set(params.keys())) {
		if (params.getAll(key).length > 1) return oauthError('invalid_request');
	}

	const origin = new URL(c.req.url).origin;
	const resource = params.get('resource');
	if (resource !== null && resource !== `${origin}/mcp`) {
		return oauthError('invalid_target');
	}

	const grantType = params.get('grant_type');
	if (!grantType) return oauthError('invalid_request');

	const now = Date.now();
	if (grantType === 'authorization_code') return exchangeCode(c, params, now);
	if (grantType === 'refresh_token') return renewToken(c, params, now);
	return oauthError('unsupported_grant_type');
}

export function registerOAuthRoutes(app: Hono<{ Bindings: Env }>): void {
	const protectedResource = (c: AppContext) => {
		const origin = new URL(c.req.url).origin;
		return noStoreJson({
			resource: `${origin}/mcp`,
			authorization_servers: [origin],
			bearer_methods_supported: ['header'],
		});
	};
	app.get('/.well-known/oauth-protected-resource', protectedResource);
	app.get('/.well-known/oauth-protected-resource/mcp', protectedResource);
	app.get('/.well-known/oauth-authorization-server', (c) => {
		const origin = new URL(c.req.url).origin;
		return noStoreJson({
			issuer: origin,
			authorization_endpoint: `${origin}/api/oauth/authorize`,
			token_endpoint: `${origin}/api/oauth/token`,
			response_types_supported: ['code'],
			grant_types_supported: ['authorization_code', 'refresh_token'],
			code_challenge_methods_supported: ['S256'],
			token_endpoint_auth_methods_supported: ['none'],
			client_id_metadata_document_supported: true,
			authorization_response_iss_parameter_supported: true,
		});
	});

	app.get('/api/oauth/authorize', handleAuthorize);
	app.post('/api/oauth/authorize/status', handleAuthorizeStatus);
	app.post('/api/oauth/authorize/cancel', handleAuthorizeCancel);
	app.post('/api/oauth/token', limitBody(SMALL_BODY_BYTES), handleToken);
}
