import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { Hono } from 'hono';
import {
	type AppContext,
	type Env,
	isPlainObject,
	LAST_SEEN_INTERVAL_MS,
	readToken,
} from './accounts';
import { callTool, TOOLS } from './agent-tools';
import { sha256Hex } from './codes';
import { IDLE_TTL_MS } from './oauth';
import * as schema from './schema';

const MODERN_VERSION = '2026-07-28';
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS] as const;
const LEGACY_VERSION_SET = new Set<string>(LEGACY_VERSIONS);

const MAX_BODY_BYTES = 64 * 1024;
const DISCOVER_TTL_MS = 3_600_000;
const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion';
const SERVER_INFO_META = 'io.modelcontextprotocol/serverInfo';
const SERVER_INFO = { name: 'gymdrn', version: '0.0.1' };
const INSTRUCTIONS =
	'Read-only access to the user’s gymdrn workout tracker: exercise library (English and Portuguese), routines, past workouts, and per-exercise progress and personal records. Weights are in kg, set durations in seconds, and timestamps are ISO 8601 UTC. In routines, a null weight means "same as last time".';

const decoder = new TextDecoder();
const strictDecoder = new TextDecoder('utf-8', { fatal: true });
const BASE64_PREFIX = '=?base64?';
const BASE64_SUFFIX = '?=';

type JsonRpcId = string | number;

function noStoreJson(body: unknown, status: 200 | 400 | 404 | 500 = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=UTF-8',
			'Cache-Control': 'no-store',
		},
	});
}

function rpcResult(id: JsonRpcId, result: Record<string, unknown>): Response {
	return noStoreJson({ jsonrpc: '2.0', id, result }, 200);
}

function rpcError(
	id: JsonRpcId | null,
	code: number,
	message: string,
	status: 200 | 400 | 404 | 500,
	data?: unknown,
): Response {
	const error = data === undefined ? { code, message } : { code, message, data };
	return noStoreJson({ jsonrpc: '2.0', id, error }, status);
}

function isValidOrigin(origin: string): boolean {
	try {
		const url = new URL(origin);
		return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin;
	} catch {
		return false;
	}
}

async function readBody(req: Request, maxBytes: number): Promise<string | null> {
	const declared = req.headers.get('Content-Length');
	if (declared !== null) {
		const length = Number(declared);
		if (Number.isFinite(length) && length > maxBytes) return null;
	}
	if (!req.body) return '';
	const reader = req.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return decoder.decode(bytes);
}

async function authenticateAgent(c: AppContext): Promise<{
	id: string;
	userId: string;
	tokenHash: string;
	lastSeenAt: number;
	previousRefreshHash: string | null;
} | null> {
	const token = readToken(c.req.header('Authorization'));
	if (!token) return null;
	const tokenHash = await sha256Hex(token);
	const db = drizzle(c.env.DB, { schema });
	const [agent] = await db
		.select({
			id: schema.agents.id,
			userId: schema.agents.userId,
			tokenHash: schema.agents.tokenHash,
			lastSeenAt: schema.agents.lastSeenAt,
			tokenExpiresAt: schema.agents.tokenExpiresAt,
			previousRefreshHash: schema.agents.previousRefreshHash,
		})
		.from(schema.agents)
		.where(eq(schema.agents.tokenHash, tokenHash));
	if (!agent) return null;
	const now = Date.now();
	if (agent.tokenExpiresAt !== null && agent.tokenExpiresAt <= now) return null;
	if (agent.lastSeenAt <= now - IDLE_TTL_MS) return null;
	return agent;
}

function decodeHeaderValue(value: string | undefined): string | null {
	if (value === undefined) return null;
	if (!value.startsWith(BASE64_PREFIX) || !value.endsWith(BASE64_SUFFIX)) return value;
	const encoded = value.slice(BASE64_PREFIX.length, -BASE64_SUFFIX.length);
	if (encoded.length === 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return null;
	try {
		const binary = atob(encoded);
		const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
		return strictDecoder.decode(bytes);
	} catch {
		return null;
	}
}

async function handleToolCall(
	db: D1Database,
	userId: string,
	requestId: JsonRpcId,
	params: Record<string, unknown>,
	modern: boolean,
): Promise<Response> {
	const toolName = Object.hasOwn(params, 'name') ? params.name : undefined;
	if (typeof toolName !== 'string') {
		return rpcError(requestId, -32602, 'Unknown tool', 200);
	}
	const toolArgs = Object.hasOwn(params, 'arguments') ? params.arguments : undefined;
	const result = await callTool(db, userId, toolName, toolArgs);
	if (!result) return rpcError(requestId, -32602, 'Unknown tool', 200);
	return rpcResult(requestId, modern ? modernResult({ ...result }) : { ...result });
}

function modernResult(result: Record<string, unknown>, cacheable = false): Record<string, unknown> {
	return {
		...result,
		resultType: 'complete',
		...(cacheable ? { ttlMs: DISCOVER_TTL_MS, cacheScope: 'public' } : {}),
		_meta: { [SERVER_INFO_META]: SERVER_INFO },
	};
}

async function handleMcp(c: AppContext): Promise<Response> {
	if (c.req.method !== 'POST') {
		return new Response(null, {
			status: 405,
			headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
		});
	}

	const origin = c.req.header('Origin');
	if (origin !== undefined && !isValidOrigin(origin)) {
		return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
	}

	let requestId: JsonRpcId | null = null;
	try {
		const agent = await authenticateAgent(c);
		if (!agent) {
			const sentToken = Boolean(c.req.header('Authorization')?.trim());
			const requestOrigin = new URL(c.req.url).origin;
			const challenge = `Bearer resource_metadata="${requestOrigin}/.well-known/oauth-protected-resource/mcp"${sentToken ? ', error="invalid_token"' : ''}`;
			return new Response(null, {
				status: 401,
				headers: { 'WWW-Authenticate': challenge, 'Cache-Control': 'no-store' },
			});
		}

		const rawBody = await readBody(c.req.raw, MAX_BODY_BYTES);
		if (rawBody === null) {
			return new Response(null, { status: 413, headers: { 'Cache-Control': 'no-store' } });
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(rawBody);
		} catch {
			return rpcError(null, -32700, 'Parse error', 400);
		}

		if (!isPlainObject(parsed) || parsed.jsonrpc !== '2.0' || typeof parsed.method !== 'string') {
			return rpcError(null, -32600, 'Invalid Request', 400);
		}

		const hasId = Object.hasOwn(parsed, 'id');
		if (hasId) {
			const id = parsed.id;
			if (
				(typeof id !== 'string' && typeof id !== 'number') ||
				(typeof id === 'number' && !Number.isFinite(id))
			) {
				return rpcError(null, -32600, 'Invalid Request', 400);
			}
			requestId = id;
		}

		if (Object.hasOwn(parsed, 'params') && !isPlainObject(parsed.params)) {
			return rpcError(requestId, -32600, 'Invalid Request', 400);
		}

		const now = Date.now();
		const needsLastSeen = now - agent.lastSeenAt >= LAST_SEEN_INTERVAL_MS;
		const needsClearPrevious = agent.previousRefreshHash !== null;
		if (needsLastSeen && needsClearPrevious) {
			await c.env.DB.prepare(
				'UPDATE agents SET last_seen_at = ?, previous_refresh_hash = CASE WHEN previous_refresh_hash = ? AND token_hash = ? THEN NULL ELSE previous_refresh_hash END WHERE id = ? AND user_id = ?',
			)
				.bind(now, agent.previousRefreshHash, agent.tokenHash, agent.id, agent.userId)
				.run();
		} else if (needsClearPrevious) {
			await c.env.DB.prepare(
				'UPDATE agents SET previous_refresh_hash = NULL WHERE id = ? AND user_id = ? AND previous_refresh_hash = ? AND token_hash = ?',
			)
				.bind(agent.id, agent.userId, agent.previousRefreshHash, agent.tokenHash)
				.run();
		} else if (needsLastSeen) {
			await c.env.DB.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ? AND user_id = ?')
				.bind(now, agent.id, agent.userId)
				.run();
		}

		if (!hasId || requestId === null) {
			return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
		}

		const method = parsed.method;
		const params = isPlainObject(parsed.params) ? parsed.params : {};
		const meta = isPlainObject(params._meta) ? params._meta : undefined;
		const hasMetaVersion = meta !== undefined && Object.hasOwn(meta, PROTOCOL_VERSION_META);
		const metaVersion = hasMetaVersion ? meta[PROTOCOL_VERSION_META] : undefined;
		const versionHeader = c.req.header('MCP-Protocol-Version');
		const isModern = hasMetaVersion || versionHeader === MODERN_VERSION;

		if (isModern) {
			if (hasMetaVersion && metaVersion !== MODERN_VERSION) {
				return rpcError(requestId, -32022, 'Unsupported protocol version', 400, {
					supported: [...SUPPORTED_VERSIONS],
					requested: metaVersion,
				});
			}
			const methodHeader = c.req.header('Mcp-Method');
			if (
				metaVersion !== versionHeader ||
				!versionHeader ||
				methodHeader !== method ||
				(method === 'tools/call' &&
					(typeof params.name !== 'string' ||
						decodeHeaderValue(c.req.header('Mcp-Name')) !== params.name))
			) {
				return rpcError(requestId, -32020, 'Protocol header mismatch', 400);
			}

			if (method === 'server/discover') {
				return rpcResult(
					requestId,
					modernResult(
						{
							supportedVersions: [...SUPPORTED_VERSIONS],
							capabilities: { tools: {} },
							instructions: INSTRUCTIONS,
						},
						true,
					),
				);
			}
			if (method === 'tools/list') {
				return rpcResult(requestId, modernResult({ tools: TOOLS }, true));
			}
			if (method === 'tools/call') {
				return await handleToolCall(c.env.DB, agent.userId, requestId, params, true);
			}
			return rpcError(requestId, -32601, 'Method not found', 404);
		}

		if (versionHeader !== undefined && !LEGACY_VERSION_SET.has(versionHeader)) {
			return rpcError(requestId, -32022, 'Unsupported protocol version', 400, {
				supported: [...SUPPORTED_VERSIONS],
				requested: versionHeader,
			});
		}

		if (method === 'initialize') {
			const requested =
				typeof params.protocolVersion === 'string' ? params.protocolVersion : undefined;
			const protocolVersion =
				requested !== undefined && LEGACY_VERSION_SET.has(requested) ? requested : '2025-11-25';
			return rpcResult(requestId, {
				protocolVersion,
				capabilities: { tools: {} },
				serverInfo: SERVER_INFO,
				instructions: INSTRUCTIONS,
			});
		}
		if (method === 'ping') {
			return rpcResult(requestId, {});
		}
		if (method === 'tools/list') {
			return rpcResult(requestId, { tools: TOOLS });
		}
		if (method === 'tools/call') {
			return await handleToolCall(c.env.DB, agent.userId, requestId, params, false);
		}
		return rpcError(requestId, -32601, 'Method not found', 200);
	} catch (err) {
		console.error(err instanceof Error ? (err.cause ?? err) : err);
		return rpcError(requestId, -32603, 'Internal error', 500);
	}
}

export function registerMcpRoutes(app: Hono<{ Bindings: Env }>): void {
	app.all('/mcp', handleMcp);
}
