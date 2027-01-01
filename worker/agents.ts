import { and, asc, eq, gt } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { Hono } from 'hono';
import type { AgentRequest, ConnectedAgent } from '../src/lib/sync/protocol';
import {
	type AppContext,
	apiError,
	countAttempt,
	type Env,
	IDLE_TTL_MS,
	isPlainObject,
	limitBody,
	readJson,
	requireSession,
	SMALL_BODY_BYTES,
} from './accounts';
import { knownApp } from './oauth';
import * as schema from './schema';

const NUMBER_PATTERN = /^\d{6}$/;

async function lookUpRequest(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;

	const now = Date.now();
	const limit = await countAttempt(c.env, `agent-request:${session.userId}`, now);
	if (!limit.allowed) {
		c.header('Retry-After', String(limit.retryAfter));
		return apiError(c, 'too-many', 429);
	}

	const parsed = await readJson(c);
	if (!parsed.ok || !isPlainObject(parsed.value) || typeof parsed.value.number !== 'string') {
		return apiError(c, 'invalid', 400);
	}
	const number = parsed.value.number.replace(/[\s-]+/g, '');
	if (!NUMBER_PATTERN.test(number)) return apiError(c, 'code', 401);

	const claim = await c.env.DB.prepare(
		`UPDATE agent_requests
		 SET user_id = ?
		 WHERE number = ?
		   AND status = 'waiting'
		   AND expires_at > ?
		   AND (user_id IS NULL OR user_id = ?)`,
	)
		.bind(session.userId, number, now, session.userId)
		.run();
	if ((claim.meta.changes ?? 0) !== 1) return apiError(c, 'code', 401);

	const db = drizzle(c.env.DB, { schema });
	const [row] = await db
		.select({
			id: schema.agentRequests.id,
			clientId: schema.agentRequests.clientId,
			redirectUri: schema.agentRequests.redirectUri,
			expiresAt: schema.agentRequests.expiresAt,
		})
		.from(schema.agentRequests)
		.where(
			and(eq(schema.agentRequests.number, number), eq(schema.agentRequests.userId, session.userId)),
		);
	if (!row) return apiError(c, 'code', 401);

	const response: AgentRequest = {
		id: row.id,
		app: knownApp(row.clientId, row.redirectUri) ?? 'Agent',
		expiresAt: row.expiresAt,
	};
	return c.json(response);
}

async function approveRequest(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const id = c.req.param('id');
	if (!id) return apiError(c, 'missing', 404);
	// An app from before agents could write sends nothing, because its screen said they can't.
	const body = await readJson(c);
	const canWrite = body.ok && isPlainObject(body.value) && body.value.canWrite === true;
	const now = Date.now();
	const result = await c.env.DB.prepare(
		`UPDATE agent_requests
		 SET status = CASE WHEN status = 'waiting' THEN 'approved' ELSE status END,
		     can_write = CASE WHEN status = 'waiting' THEN ? ELSE can_write END,
		     approved_at = CASE WHEN status = 'waiting' THEN ? ELSE approved_at END
		 WHERE id = ? AND user_id = ?
		   AND ((status = 'waiting' AND expires_at > ?) OR status IN ('approved', 'used'))`,
	)
		.bind(canWrite ? 1 : 0, now, id, session.userId, now)
		.run();
	if ((result.meta.changes ?? 0) !== 1) return apiError(c, 'missing', 404);
	return c.body(null, 204);
}

/** Also undoes an approval: its answer may have been lost, so the person says no to what is already approved. */
async function refuseRequest(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const id = c.req.param('id');
	if (!id) return apiError(c, 'missing', 404);
	const now = Date.now();
	const refuse = c.env.DB.prepare(
		`UPDATE agent_requests
		 SET status = 'refused', code_hash = NULL, code_expires_at = NULL
		 WHERE id = ? AND user_id = ?
		   AND ((status = 'waiting' AND expires_at > ?) OR status IN ('approved', 'used', 'refused'))`,
	).bind(id, session.userId, now);
	const endAgent = c.env.DB.prepare(
		`DELETE FROM agents
		 WHERE user_id = ?
		   AND id = (SELECT agent_id FROM agent_requests WHERE id = ? AND user_id = ?)`,
	).bind(session.userId, id, session.userId);
	const [result] = await c.env.DB.batch([refuse, endAgent]);
	if ((result?.meta.changes ?? 0) !== 1) return apiError(c, 'missing', 404);
	return c.body(null, 204);
}

async function listAgents(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const cutoff = Date.now() - IDLE_TTL_MS;
	const db = drizzle(c.env.DB, { schema });
	const rows: ConnectedAgent[] = await db
		.select({
			id: schema.agents.id,
			name: schema.agents.name,
			createdAt: schema.agents.createdAt,
			lastSeenAt: schema.agents.lastSeenAt,
			canWrite: schema.agents.canWrite,
			requestId: schema.agentRequests.id,
		})
		.from(schema.agents)
		.leftJoin(
			schema.agentRequests,
			and(
				eq(schema.agentRequests.userId, session.userId),
				eq(schema.agentRequests.agentId, schema.agents.id),
			),
		)
		.where(and(eq(schema.agents.userId, session.userId), gt(schema.agents.lastSeenAt, cutoff)))
		.orderBy(asc(schema.agents.createdAt), asc(schema.agents.id));
	return c.json(rows);
}

async function deleteAgent(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;
	const id = c.req.param('id');
	if (!id) return c.body(null, 204);
	const db = drizzle(c.env.DB, { schema });
	await db
		.delete(schema.agents)
		.where(
			session.isOwner
				? eq(schema.agents.id, id)
				: and(eq(schema.agents.id, id), eq(schema.agents.userId, session.userId)),
		);
	return c.body(null, 204);
}

export function registerAgentRoutes(app: Hono<{ Bindings: Env }>): void {
	app.post('/api/agents/requests', limitBody(SMALL_BODY_BYTES), lookUpRequest);
	app.post('/api/agents/requests/:id/approve', limitBody(SMALL_BODY_BYTES), approveRequest);
	app.post('/api/agents/requests/:id/refuse', refuseRequest);
	app.get('/api/agents', listAgents);
	app.delete('/api/agents/:id', deleteAgent);
}
