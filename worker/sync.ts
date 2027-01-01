import type { Hono } from 'hono';
import { merge, sameDocument } from '../src/lib/sync/merge';
import {
	type DocumentKind,
	MAX_DOCUMENTS,
	MAX_REQUEST_BYTES,
	PAGE,
	type SyncDocument,
	type SyncResult,
} from '../src/lib/sync/protocol';
import {
	type AppContext,
	apiError,
	type Env,
	isPlainObject,
	LAST_SEEN_INTERVAL_MS,
	limitBody,
	readJson,
	requireSession,
	type Session,
} from './accounts';
import { validateDocument } from './validate';

const MAX_RETRIES = 8;

interface PullRow {
	seq: number;
	data: string;
}

interface StoredRow {
	kind: string;
	id: string;
	data: string;
}

interface ValidItem {
	index: number;
	doc: SyncDocument;
	key: string;
}

function parseSyncRequest(raw: unknown): { cursor: number; documents: unknown[] } | null {
	if (!isPlainObject(raw)) return null;
	const { cursor, documents } = raw;
	if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0) return null;
	if (cursor > Number.MAX_SAFE_INTEGER) return null;
	if (!Array.isArray(documents) || documents.length > MAX_DOCUMENTS) return null;
	return { cursor, documents };
}

function syncJson(
	c: AppContext,
	results: SyncResult[],
	pulledRows: PullRow[],
	cursor: number,
	more: boolean,
): Response {
	// Splice stored JSON text directly so pulled documents are never parsed or re-stringified.
	const body =
		`{"results":${JSON.stringify(results)},` +
		`"documents":[${pulledRows.map((row) => row.data).join(',')}],` +
		`"cursor":${cursor},"more":${more}}`;
	return c.body(body, 200, { 'Content-Type': 'application/json; charset=UTF-8' });
}

function touchSessionStatement(
	env: Env,
	session: Session,
	now: number,
): D1PreparedStatement | null {
	if (now - session.lastSeenAt < LAST_SEEN_INTERVAL_MS) return null;
	return env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ? AND user_id = ?').bind(
		now,
		session.id,
		session.userId,
	);
}

async function pull(
	c: AppContext,
	session: Session,
	cursor: number,
	results: SyncResult[],
	touch: D1PreparedStatement | null,
): Promise<Response> {
	const statements: D1PreparedStatement[] = [
		c.env.DB.prepare('SELECT rev FROM users WHERE id = ?').bind(session.userId),
		c.env.DB.prepare(
			`SELECT seq, data FROM records
			 WHERE user_id = ?
			   AND seq > CASE WHEN ? > (SELECT rev FROM users WHERE id = ?) THEN 0 ELSE ? END
			 ORDER BY seq ASC
			 LIMIT ?`,
		).bind(session.userId, cursor, session.userId, cursor, PAGE + 1),
	];
	if (touch) statements.push(touch);

	const [revResult, rowsResult] = await c.env.DB.batch(statements);
	const revRow = revResult?.results[0] as { rev: number } | undefined;
	if (!revRow) return apiError(c, 'session', 401);

	const rows = (rowsResult?.results ?? []) as PullRow[];
	const more = rows.length > PAGE;
	const pageRows = more ? rows.slice(0, PAGE) : rows;
	const lastSeq = pageRows.at(-1)?.seq;
	const nextCursor = lastSeq !== undefined ? lastSeq : Math.min(cursor, revRow.rev);
	return syncJson(c, results, pageRows, nextCursor, more);
}

interface Merged {
	stored: string | null;
	doc: SyncDocument;
	text: string;
}

/**
 * Works on text while nothing differs: most uploads are new documents or repeats, and there are
 * 10 ms for all of them.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
function prepareMerge(
	storedRows: StoredRow[],
	validItems: ValidItem[],
	resultsTemplate: (SyncResult | undefined)[],
): { changed: [DocumentKind, string, string][]; results: SyncResult[] } {
	const stored = new Map(
		storedRows.map(({ kind, id, data }) => [JSON.stringify([kind, id]), data] as const),
	);
	const merged = new Map<string, Merged>();
	const sent = validItems.map((item) => {
		// With itself, which sorts its sets.
		const doc = merge(item.doc, item.doc);
		return { ...item, doc, text: JSON.stringify(doc) };
	});

	for (const { key, doc, text } of sent) {
		const before = merged.get(key);
		const beforeText = before?.text ?? stored.get(key);
		if (beforeText === undefined) {
			merged.set(key, { stored: null, doc, text });
		} else if (beforeText === text) {
			if (!before) merged.set(key, { stored: beforeText, doc, text });
		} else {
			const next = merge(before?.doc ?? (JSON.parse(beforeText) as SyncDocument), doc);
			merged.set(key, {
				stored: before ? before.stored : beforeText,
				doc: next,
				text: JSON.stringify(next),
			});
		}
	}

	const changed: [DocumentKind, string, string][] = [];
	for (const entry of merged.values()) {
		if (entry.stored === entry.text) continue;
		if (entry.stored !== null && sameDocument(JSON.parse(entry.stored), entry.doc)) continue;
		changed.push([entry.doc.kind, entry.doc.data.id, entry.text]);
	}

	const results = resultsTemplate.slice() as SyncResult[];
	for (const { index, key, doc, text } of sent) {
		const result: SyncResult = { kind: doc.kind, id: doc.data.id };
		const entry = merged.get(key);
		if (entry && entry.text !== text && !sameDocument(entry.doc, doc)) result.document = entry.doc;
		results[index] = result;
	}
	return { changed, results };
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #60
async function handleSync(c: AppContext): Promise<Response> {
	const session = await requireSession(c);
	if (session instanceof Response) return session;

	const parsedJson = await readJson(c);
	if (!parsedJson.ok) return apiError(c, 'invalid', 400);
	const request = parseSyncRequest(parsedJson.value);
	if (!request) return apiError(c, 'invalid', 400);

	const resultsTemplate: (SyncResult | undefined)[] = new Array(request.documents.length);
	const validItems: ValidItem[] = [];
	const uniquePairs = new Map<string, [DocumentKind, string]>();

	for (let i = 0; i < request.documents.length; i++) {
		const checked = validateDocument(request.documents[i]);
		if (!checked.ok) {
			resultsTemplate[i] = { kind: checked.kind, id: checked.id, refused: true };
			continue;
		}
		const doc = checked.document;
		const key = JSON.stringify([doc.kind, doc.data.id]);
		validItems.push({ index: i, doc, key });
		uniquePairs.set(key, [doc.kind, doc.data.id]);
	}

	const now = Date.now();
	const touch = touchSessionStatement(c.env, session, now);
	if (validItems.length === 0) {
		return pull(c, session, request.cursor, resultsTemplate as SyncResult[], touch);
	}

	const pairsJson = JSON.stringify([...uniquePairs.values()]);
	for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
		const [revResult, existingResult] = await c.env.DB.batch([
			c.env.DB.prepare('SELECT rev FROM users WHERE id = ?').bind(session.userId),
			c.env.DB.prepare(
				`SELECT r.kind, r.id, r.data
				 FROM records r
				 JOIN json_each(?) j
				   ON r.kind = json_extract(j.value, '$[0]')
				  AND r.id = json_extract(j.value, '$[1]')
				 WHERE r.user_id = ?`,
			).bind(pairsJson, session.userId),
		]);

		const revRow = revResult?.results[0] as { rev: number } | undefined;
		if (!revRow) return apiError(c, 'session', 401);
		const oldRev = revRow.rev;
		const storedRows = (existingResult?.results ?? []) as StoredRow[];
		const { changed, results } = prepareMerge(storedRows, validItems, resultsTemplate);

		if (changed.length === 0) {
			return pull(c, session, request.cursor, results, touch);
		}

		// Guard users.rev (NOT NULL) so a concurrent upload or ended session aborts the whole batch.
		const statements: D1PreparedStatement[] = [
			c.env.DB.prepare(
				`UPDATE users
				 SET rev = CASE
				   WHEN rev = ? AND EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = ?)
				   THEN rev + ?
				   ELSE NULL
				 END
				 WHERE id = ?`,
			).bind(oldRev, session.id, session.userId, changed.length, session.userId),
			c.env.DB.prepare(
				`INSERT INTO records (user_id, kind, id, seq, data)
				 SELECT ?, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'),
				        ? + CAST(j.key AS INTEGER) + 1, json_extract(j.value, '$[2]')
				 FROM json_each(?) j
				 WHERE true
				 ON CONFLICT (user_id, kind, id) DO UPDATE SET
				   seq = excluded.seq,
				   data = excluded.data`,
			).bind(session.userId, oldRev, JSON.stringify(changed)),
		];
		if (touch) statements.push(touch);

		try {
			await c.env.DB.batch(statements);
		} catch (err) {
			const [sessionCheck, revCheck] = await c.env.DB.batch([
				c.env.DB.prepare('SELECT 1 AS ok FROM sessions WHERE id = ? AND user_id = ?').bind(
					session.id,
					session.userId,
				),
				c.env.DB.prepare('SELECT rev FROM users WHERE id = ?').bind(session.userId),
			]);
			if (!sessionCheck?.results[0]) return apiError(c, 'session', 401);
			const latestRev = (revCheck?.results[0] as { rev: number } | undefined)?.rev;
			if (latestRev !== undefined && latestRev !== oldRev) {
				if (attempt < MAX_RETRIES - 1) {
					await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
					continue;
				}
				return c.body(null, 503);
			}
			throw err;
		}

		const newRev = oldRev + changed.length;
		// The database was restored to an earlier day. Said now, because after more uploads `rev` is
		// past this phone's cursor and nothing would show it. A lower cursor makes it send everything.
		if (request.cursor > oldRev) return syncJson(c, results, [], 0, true);
		if (request.cursor === oldRev) {
			return syncJson(c, results, [], newRev, false);
		}
		return pull(c, session, request.cursor, results, null);
	}

	return c.body(null, 503);
}

export function registerSyncRoutes(app: Hono<{ Bindings: Env }>): void {
	app.post('/api/sync', limitBody(MAX_REQUEST_BYTES), handleSync);
}
