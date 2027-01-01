import { newId } from '../db/database';
import { type Database, OPEN, type Store, type Workout } from '../db/types';
import {
	type Account,
	type ApiError,
	type DocumentKind,
	MAX_DOCUMENT_BYTES,
	MAX_DOCUMENTS,
	MAX_REQUEST_BYTES,
	type SignInRequest,
	type SyncDocument,
	type SyncRequest,
	type SyncResponse,
	type SyncResult,
} from './protocol';
import {
	applyDocument,
	deleteMeta,
	isDocumentKind,
	type OutboxEntry,
	putMeta,
	queueAllDocuments,
	readDocument,
	readMeta,
	type StoredAccount,
} from './records';

export type Send = (path: string, init?: RequestInit) => Promise<Response>;
export type SignInResult = 'ok' | 'code' | 'other-account' | 'too-many' | 'offline' | 'failed';
export type RunResult = 'synced' | 'signed-out' | 'ended' | 'offline' | 'failed';

export interface PhoneStatus {
	account: Account | null;
	/** The server ended the session. False after signing out by hand. */
	ended: boolean;
	/** Somebody was signed in here before, so there may be a backup. */
	wasSignedIn: boolean;
	/** Documents to upload, without refused ones and without a workout under way. */
	waiting: number;
	refused: number;
	/** A workout is under way, so it is not backed up yet. */
	underWay: boolean;
	lastSyncedAt: number | null;
}

export type CallResult =
	{ ok: true; data: unknown } | { ok: false; error: ApiError | 'offline' | 'failed' };

export interface Engine {
	signIn(code: string, phone: string): Promise<SignInResult>;
	signOut(): Promise<void>;
	/** Sends and receives until there is nothing left. */
	run(): Promise<RunResult>;
	/** Sends refused documents again on the next run. */
	retryRefused(): Promise<void>;
	status(): Promise<PhoneStatus>;
	/** Sends an authorised JSON request without exposing the token. */
	call(method: string, path: string, body?: unknown): Promise<CallResult>;
}

export interface EngineOptions {
	send?: Send;
	onReceived?: () => void;
}

interface BatchItem {
	doc: SyncDocument;
	change: string;
}

/**
 * A code and the token sent with it, kept until a sign-in works: the server may have accepted it
 * without the phone hearing. Each code has its own, because a token is only ever used once.
 */
interface SignInTry {
	code: string;
	token: string;
}

interface OutboxAction {
	kind: DocumentKind;
	id: string;
	change: string;
}

const LOCK_NAME = 'gymdrn-sync';
/** Set once this phone has asked for the versions that an older app dropped. */
const UNDO_KEY = 'undoAsked';
const REQUEST_TIMEOUT_MS = 30_000;
const CHUNK_SIZE = 5;
const REQUEST_OVERHEAD_BYTES = 1024;
const MAX_BATCH_BYTES = MAX_REQUEST_BYTES - REQUEST_OVERHEAD_BYTES;
const MIN_BATCH_BYTES = 16 * 1024;
const WRITE_STORES: Store[] = ['meta', 'outbox', 'workouts', 'sets', 'routines', 'customExercises'];
const READ_STORES: Store[] = ['outbox', 'workouts', 'sets', 'routines', 'customExercises'];
const RELAXED: IDBTransactionOptions = { durability: 'relaxed' };
const STRICT: IDBTransactionOptions = { durability: 'strict' };
const MAX_SIGN_IN_TRIES = 10;

const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function byteLength(doc: SyncDocument): number {
	return encoder.encode(JSON.stringify(doc)).byteLength;
}

function yieldTurn(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function newToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
	if (typeof navigator !== 'undefined' && navigator.locks?.request) {
		return navigator.locks.request(LOCK_NAME, () => fn());
	}
	return fn();
}

function parseAccount(raw: unknown): Account | null {
	if (!isRecord(raw)) return null;
	const { userId, name, isOwner } = raw;
	if (typeof userId !== 'string' || userId.length === 0) return null;
	if (typeof name !== 'string' || typeof isOwner !== 'boolean') return null;
	return { userId, name, isOwner };
}

function isSafeCursor(value: unknown): value is number {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= Number.MAX_SAFE_INTEGER
	);
}

function isValidDocument(value: unknown): value is SyncDocument {
	if (!isRecord(value) || !isDocumentKind(value.kind) || !isRecord(value.data)) return false;
	const { id, updatedAt, deleted } = value.data;
	if (typeof id !== 'string' || id.length === 0) return false;
	if (!isSafeCursor(updatedAt) || typeof deleted !== 'boolean') return false;
	if (value.kind === 'workouts') {
		if (!Array.isArray(value.data.sets) || typeof value.data.finishedAt !== 'number') return false;
	}
	return true;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
function parseSyncResponse(raw: unknown, sent: BatchItem[]): SyncResponse | null {
	if (!isRecord(raw)) return null;
	const { results, documents, cursor, more } = raw;
	if (!isSafeCursor(cursor) || typeof more !== 'boolean') return null;
	if (!Array.isArray(results) || results.length !== sent.length) return null;
	if (!Array.isArray(documents) || !documents.every(isValidDocument)) return null;

	for (let i = 0; i < sent.length; i++) {
		const expected = sent[i];
		const item = results[i];
		if (!expected || !isRecord(item)) return null;
		if (item.kind !== expected.doc.kind || item.id !== expected.doc.data.id) return null;
		if (item.refused !== undefined && item.refused !== true) return null;
		if (item.document !== undefined) {
			if (!isValidDocument(item.document)) return null;
			if (
				item.document.kind !== expected.doc.kind ||
				item.document.data.id !== expected.doc.data.id
			) {
				return null;
			}
		}
	}

	return {
		results: results as SyncResult[],
		documents,
		cursor,
		more,
	};
}

const API_ERRORS: ReadonlySet<string> = new Set<ApiError>([
	'invalid',
	'code',
	'session',
	'forbidden',
	'missing',
	'other-account',
	'too-large',
	'too-many',
]);

async function readErrorCode(response: Response): Promise<string | undefined> {
	try {
		const body = await response.json();
		return isRecord(body) && typeof body.error === 'string' ? body.error : undefined;
	} catch {
		return undefined;
	}
}

function isApiError(value: string | undefined): value is ApiError {
	return value !== undefined && API_ERRORS.has(value);
}

export function createEngine(db: Database, options: EngineOptions = {}): Engine {
	const send: Send = options.send ?? ((path, init) => fetch(path, init));
	const onReceived = options.onReceived;
	let running: Promise<RunResult> | null = null;
	// Halved each time a run doesn't get through, so a weak signal still sends something.
	let batchBytes = MAX_BATCH_BYTES;
	let askedForUndo = false;

	async function postJson(
		path: string,
		body: unknown,
		token?: string,
	): Promise<{ ok: true; response: Response } | { ok: false }> {
		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		if (token) headers.Authorization = `Bearer ${token}`;
		try {
			const response = await send(path, {
				method: 'POST',
				headers,
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			return { ok: true, response };
		} catch {
			return { ok: false };
		}
	}

	async function applyOutboxActions(
		token: string,
		toDrop: OutboxAction[],
		toRefuse: OutboxAction[],
	): Promise<boolean> {
		if (toDrop.length === 0 && toRefuse.length === 0) return true;
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
		return db.transact(['meta', 'outbox'], 'readwrite', RELAXED, async (tx, done) => {
			const account = await readMeta<StoredAccount | null>(tx, 'account');
			if (account?.token !== token) return false;
			const outbox = tx.objectStore('outbox');
			const targets = [...toDrop, ...toRefuse];
			const current = (await Promise.all(
				targets.map((item) => outbox.get([item.kind, item.id])),
			)) as (OutboxEntry | undefined)[];
			const writes: Promise<unknown>[] = [];
			for (let i = 0; i < targets.length; i++) {
				const target = targets[i];
				const entry = current[i];
				if (!target || entry?.change !== target.change) continue;
				if (i < toDrop.length) {
					writes.push(outbox.delete([target.kind, target.id]));
				} else {
					writes.push(
						outbox.put({
							kind: target.kind,
							id: target.id,
							change: target.change,
							refused: true,
						}),
					);
				}
			}
			await Promise.all(writes);
			await done;
			return true;
		});
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
	async function readNextBatch(
		token: string,
	): Promise<{ ok: true; batch: BatchItem[] } | { ok: false; reason: 'signed-out' | 'failed' }> {
		const candidates = await db.transact(['outbox'], 'readonly', undefined, async (tx) => {
			const all = (await tx.objectStore('outbox').getAll()) as OutboxEntry[];
			return all.filter((entry) => !entry.refused && isDocumentKind(entry.kind));
		});

		const batch: BatchItem[] = [];
		let totalBytes = 0;

		for (let offset = 0; offset < candidates.length; offset += CHUNK_SIZE) {
			if (batch.length >= MAX_DOCUMENTS) break;
			const slice = candidates.slice(offset, offset + CHUNK_SIZE);
			const readChunk = await db.transact(READ_STORES, 'readonly', undefined, async (tx) => {
				const outbox = tx.objectStore('outbox');
				const items: {
					entry: OutboxEntry;
					read: Awaited<ReturnType<typeof readDocument>>;
				}[] = [];
				for (const candidate of slice) {
					const fresh = (await outbox.get([candidate.kind, candidate.id])) as
						| OutboxEntry
						| undefined;
					if (!fresh || fresh.refused) continue;
					items.push({ entry: fresh, read: await readDocument(tx, fresh.kind, fresh.id) });
				}
				return items;
			});

			const toDrop: OutboxAction[] = [];
			const toRefuse: OutboxAction[] = [];
			let full = false;

			for (const { entry, read } of readChunk) {
				if (read.status === 'missing' || read.status === 'open-deleted') {
					toDrop.push({ kind: entry.kind, id: entry.id, change: entry.change });
					continue;
				}
				if (read.status === 'open-live') continue;

				const docBytes = byteLength(read.doc);
				if (docBytes > MAX_DOCUMENT_BYTES) {
					toRefuse.push({ kind: entry.kind, id: entry.id, change: entry.change });
					continue;
				}

				const cost = docBytes + (batch.length > 0 ? 1 : 0);
				if (batch.length >= MAX_DOCUMENTS || (batch.length > 0 && totalBytes + cost > batchBytes)) {
					full = true;
					break;
				}
				batch.push({ doc: read.doc, change: entry.change });
				totalBytes += cost;
			}

			const stillSignedIn = await applyOutboxActions(token, toDrop, toRefuse);
			if (!stillSignedIn) return { ok: false, reason: 'signed-out' };
			if (full) break;
			if (offset + CHUNK_SIZE < candidates.length && batch.length < MAX_DOCUMENTS) {
				await yieldTurn();
			}
		}

		return { ok: true, batch };
	}

	async function commitChunk(
		token: string,
		sentChunk: BatchItem[],
		resultChunk: SyncResult[],
		docChunk: SyncDocument[],
		finishCursor: number | null,
		requeueAll: boolean,
	): Promise<{ aborted: boolean; changed: boolean }> {
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
		return db.transact(WRITE_STORES, 'readwrite', RELAXED, async (tx, done) => {
			const account = await readMeta<StoredAccount | null>(tx, 'account');
			if (!account || account.token !== token) {
				return { aborted: true, changed: false };
			}

			const outbox = tx.objectStore('outbox');
			let changed = false;

			for (let i = 0; i < resultChunk.length; i++) {
				const result = resultChunk[i];
				const sent = sentChunk[i];
				if (!result || !sent) continue;

				if (result.refused) {
					const entry = (await outbox.get([result.kind, result.id])) as OutboxEntry | undefined;
					if (entry?.change === sent.change) {
						await outbox.put({
							kind: result.kind,
							id: result.id,
							change: sent.change,
							refused: true,
						});
					}
					continue;
				}

				if (result.document) {
					if (await applyDocument(tx, result.document)) changed = true;
				}

				const entry = (await outbox.get([result.kind, result.id])) as OutboxEntry | undefined;
				if (entry?.change === sent.change) await outbox.delete([result.kind, result.id]);
			}

			for (const doc of docChunk) {
				if (await applyDocument(tx, doc)) changed = true;
			}

			if (finishCursor !== null) {
				await putMeta<StoredAccount>(tx, 'account', { ...account, cursor: finishCursor });
				if (requeueAll) await queueAllDocuments(tx);
			}

			await done;
			return { aborted: false, changed };
		});
	}

	async function endSession(token: string): Promise<void> {
		await db.transact(['meta'], 'readwrite', RELAXED, async (tx, done) => {
			const current = await readMeta<StoredAccount | null>(tx, 'account');
			if (current?.token !== token) return;
			await putMeta(tx, 'account', null);
			await putMeta(tx, 'ended', true);
			await done;
		});
	}

	/**
	 * An app from before undo kept agents' changes without the person's version. Sending its routines
	 * once makes the server answer with what is missing.
	 */
	async function askForUndo(): Promise<void> {
		if (askedForUndo) return;
		const stores: Store[] = ['meta', 'outbox', 'routines'];
		askedForUndo = await db.transact(stores, 'readwrite', RELAXED, async (tx, done) => {
			if (await readMeta<true>(tx, UNDO_KEY)) return true;
			if (!(await readMeta<StoredAccount | null>(tx, 'account'))) return false;
			await queueAllDocuments(tx, ['routines']);
			await putMeta(tx, UNDO_KEY, true);
			await done;
			return true;
		});
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
	async function executeRun(): Promise<RunResult> {
		let mustPull = true;
		try {
			await askForUndo();
		} catch {
			return 'failed';
		}

		for (;;) {
			let account: StoredAccount | null | undefined;
			try {
				account = await db.transact(['meta'], 'readonly', undefined, (tx) =>
					readMeta<StoredAccount | null>(tx, 'account'),
				);
			} catch {
				return 'failed';
			}
			if (!account) return 'signed-out';

			const { token, cursor: sentCursor } = account;
			let batch: BatchItem[];
			try {
				const loaded = await readNextBatch(token);
				if (!loaded.ok) return loaded.reason;
				batch = loaded.batch;
			} catch {
				return 'failed';
			}

			if (!mustPull && batch.length === 0) {
				try {
					const ok = await db.transact(['meta'], 'readwrite', RELAXED, async (tx, done) => {
						const current = await readMeta<StoredAccount | null>(tx, 'account');
						if (current?.token !== token) return false;
						await putMeta(tx, 'lastSyncedAt', Date.now());
						await done;
						return true;
					});
					if (!ok) return 'signed-out';
					batchBytes = MAX_BATCH_BYTES;
					return 'synced';
				} catch {
					return 'failed';
				}
			}

			const request: SyncRequest = {
				cursor: sentCursor,
				documents: batch.map((item) => item.doc),
			};
			const fetched = await postJson('/api/sync', request, token);
			if (!fetched.ok) return 'offline';
			const { response } = fetched;

			if (response.status === 401) {
				const errorCode = await readErrorCode(response);
				if (errorCode !== 'session') return 'failed';
				try {
					await endSession(token);
				} catch {
					return 'failed';
				}
				return 'ended';
			}

			if (!response.ok) return 'failed';

			let parsed: SyncResponse | null;
			try {
				parsed = parseSyncResponse(await response.json(), batch);
			} catch {
				return 'failed';
			}
			if (!parsed) return 'failed';

			const requeueAll = parsed.cursor < sentCursor;
			const chunks: { sent: BatchItem[]; results: SyncResult[]; docs: SyncDocument[] }[] = [];

			for (let i = 0; i < parsed.results.length; i += CHUNK_SIZE) {
				chunks.push({
					sent: batch.slice(i, i + CHUNK_SIZE),
					results: parsed.results.slice(i, i + CHUNK_SIZE),
					docs: [],
				});
			}
			for (let i = 0; i < parsed.documents.length; i += CHUNK_SIZE) {
				chunks.push({
					sent: [],
					results: [],
					docs: parsed.documents.slice(i, i + CHUNK_SIZE),
				});
			}
			if (chunks.length === 0) {
				chunks.push({ sent: [], results: [], docs: [] });
			}

			mustPull = parsed.more || requeueAll;
			for (let i = 0; i < chunks.length; i++) {
				const chunk = chunks[i];
				if (!chunk) continue;
				const isLast = i === chunks.length - 1;
				let outcome: { aborted: boolean; changed: boolean };
				try {
					outcome = await commitChunk(
						token,
						chunk.sent,
						chunk.results,
						chunk.docs,
						isLast ? parsed.cursor : null,
						isLast && requeueAll,
					);
				} catch {
					return 'failed';
				}
				if (outcome.aborted) return 'signed-out';
				if (outcome.changed) onReceived?.();
				if (!isLast) await yieldTurn();
			}

			await yieldTurn();
		}
	}

	return {
		async signIn(code: string, phone: string): Promise<SignInResult> {
			// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
			return withLock(async () => {
				// As the server reads it, so a code typed in another way keeps its token.
				const typed = code
					.toUpperCase()
					.replace(/[^0-9A-Z]/g, '')
					.replaceAll('O', '0')
					.replace(/[IL]/g, '1');
				let prep: { token: string; lastUserId: string | undefined };
				try {
					prep = await db.transact(['meta'], 'readwrite', STRICT, async (tx, done) => {
						const tries = (await readMeta<SignInTry[]>(tx, 'signInTries')) ?? [];
						const lastUserId = await readMeta<string>(tx, 'lastUserId');
						let attempt = tries.find((one) => one.code === typed);
						if (!attempt) {
							attempt = { code: typed, token: newToken() };
							await putMeta(tx, 'signInTries', [...tries, attempt].slice(-MAX_SIGN_IN_TRIES));
						}
						await done;
						return { token: attempt.token, lastUserId };
					});
				} catch {
					return 'failed';
				}

				const payload: SignInRequest = { code: typed, token: prep.token, phone };
				if (prep.lastUserId !== undefined) payload.userId = prep.lastUserId;

				const fetched = await postJson('/api/sign-in', payload);
				if (!fetched.ok) return 'offline';
				const { response } = fetched;

				if (!response.ok) {
					const errorCode = await readErrorCode(response);
					if (response.status === 401 && errorCode === 'code') return 'code';
					if (response.status === 400 && errorCode === 'invalid') return 'code';
					if (response.status === 409 && errorCode === 'other-account') return 'other-account';
					if (response.status === 429 && errorCode === 'too-many') return 'too-many';
					return 'failed';
				}

				let account: Account | null;
				try {
					account = parseAccount(await response.json());
				} catch {
					return 'failed';
				}
				if (!account) return 'failed';

				try {
					await db.transact(
						['meta', 'outbox', 'workouts', 'routines', 'customExercises'],
						'readwrite',
						STRICT,
						async (tx, done) => {
							await putMeta<StoredAccount>(tx, 'account', {
								...account,
								token: prep.token,
								cursor: 0,
							});
							await putMeta(tx, 'lastUserId', account.userId);
							await putMeta(tx, 'ended', false);
							await putMeta(tx, UNDO_KEY, true);
							await deleteMeta(tx, 'signInTries');
							await queueAllDocuments(tx);
							await done;
						},
					);
				} catch {
					return 'failed';
				}
				return 'ok';
			});
		},

		async signOut(): Promise<void> {
			const token = await db.transact(['meta'], 'readwrite', RELAXED, async (tx, done) => {
				const account = await readMeta<StoredAccount | null>(tx, 'account');
				if (account) await putMeta(tx, 'lastUserId', account.userId);
				await putMeta(tx, 'account', null);
				await putMeta(tx, 'ended', false);
				await deleteMeta(tx, 'signInTries');
				await done;
				return account?.token;
			});

			if (!token) return;
			// The phone is signed out already. Telling the server may fail, and nobody waits for it.
			void send('/api/session', {
				method: 'DELETE',
				headers: { Authorization: `Bearer ${token}` },
				keepalive: true,
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			}).catch(() => {});
		},

		run(): Promise<RunResult> {
			if (!running) {
				running = withLock(executeRun)
					.then((result) => {
						if (result === 'offline' || result === 'failed') {
							batchBytes = Math.max(MIN_BATCH_BYTES, batchBytes / 2);
						}
						return result;
					})
					.finally(() => {
						running = null;
					});
			}
			return running;
		},

		async retryRefused(): Promise<void> {
			await db.transact(['outbox'], 'readwrite', RELAXED, async (tx, done) => {
				const outbox = tx.objectStore('outbox');
				const entries = (await outbox.getAll()) as OutboxEntry[];
				const writes: Promise<unknown>[] = [];
				for (const entry of entries) {
					if (!entry.refused) continue;
					writes.push(outbox.put({ kind: entry.kind, id: entry.id, change: newId() }));
				}
				await Promise.all(writes);
				await done;
			});
		},

		async status(): Promise<PhoneStatus> {
			// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
			return db.transact(['meta', 'outbox', 'workouts'], 'readonly', undefined, async (tx) => {
				const [stored, ended, lastUserId, lastSyncedAt, entries, openRows] = (await Promise.all([
					readMeta<StoredAccount | null>(tx, 'account'),
					readMeta<boolean>(tx, 'ended'),
					readMeta<string>(tx, 'lastUserId'),
					readMeta<number | null>(tx, 'lastSyncedAt'),
					tx.objectStore('outbox').getAll(),
					tx.objectStore('workouts').index('byFinished').getAll(OPEN),
				])) as [
					StoredAccount | null | undefined,
					boolean | undefined,
					string | undefined,
					number | null | undefined,
					OutboxEntry[],
					Workout[],
				];

				const openIds = new Set(openRows.map((row) => row.id));
				const underWay = openRows.some((row) => row.deletedAt === null);
				let waiting = 0;
				let refused = 0;
				for (const entry of entries) {
					if (entry.refused) refused++;
					else if (entry.kind === 'workouts' && openIds.has(entry.id)) continue;
					else waiting++;
				}

				const account: Account | null = stored
					? { userId: stored.userId, name: stored.name, isOwner: stored.isOwner }
					: null;
				return {
					account,
					ended: ended ?? false,
					wasSignedIn: lastUserId !== undefined,
					waiting,
					refused,
					underWay,
					lastSyncedAt: lastSyncedAt ?? null,
				};
			});
		},

		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
		async call(method: string, path: string, body?: unknown): Promise<CallResult> {
			let account: StoredAccount | null | undefined;
			try {
				account = await db.transact(['meta'], 'readonly', undefined, (tx) =>
					readMeta<StoredAccount | null>(tx, 'account'),
				);
			} catch {
				return { ok: false, error: 'failed' };
			}
			if (!account) return { ok: false, error: 'session' };

			const headers: Record<string, string> = { Authorization: `Bearer ${account.token}` };
			const init: RequestInit = {
				method,
				headers,
				// Locking the phone must not stop what was just sent.
				keepalive: true,
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			};
			if (body !== undefined) {
				headers['Content-Type'] = 'application/json';
				init.body = JSON.stringify(body);
			}

			let response: Response;
			try {
				response = await send(path, init);
			} catch {
				return { ok: false, error: 'offline' };
			}

			if (response.status === 401) {
				const errorCode = await readErrorCode(response);
				if (errorCode === 'session') {
					try {
						await endSession(account.token);
					} catch {
						return { ok: false, error: 'failed' };
					}
					return { ok: false, error: 'session' };
				}
				return { ok: false, error: isApiError(errorCode) ? errorCode : 'failed' };
			}

			if (!response.ok) {
				const errorCode = await readErrorCode(response);
				return { ok: false, error: isApiError(errorCode) ? errorCode : 'failed' };
			}

			if (response.status === 204) return { ok: true, data: undefined };
			try {
				return { ok: true, data: await response.json() };
			} catch {
				return { ok: false, error: 'failed' };
			}
		},
	};
}
