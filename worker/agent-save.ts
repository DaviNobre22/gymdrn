import { afterUndo } from '../src/lib/sync/agent-change';
import type { SyncDocument } from '../src/lib/sync/protocol';
import type { RowCounter } from './agent-tools';
import { nextUtcMidnight, reserveKey } from './daily-limit';
import { validateDocument } from './validate';

const MAX_RETRIES = 8;
/** Each change stays in the routine until the person edits it, and is a write for the free plan. */
const MAX_DAILY_CHANGES = 100;

/** All that agents may write. A tool that saves anything else does not compile. */
export type AgentDocument = Extract<SyncDocument, { kind: 'routines' }>;

/** An agent the person approved for writing. */
export interface WritingAgent {
	id: string;
	userId: string;
	name: string;
}

/** Why nothing was written, in words for the agent. */
export class Refusal extends Error {}

export interface Change<T> {
	answer: T;
	/** Left out when it is saved already. */
	save?: AgentDocument;
}

/** Also as it is after an undo, which would otherwise never leave the phone. */
function checkSize(document: AgentDocument): void {
	const undone = { ...document, data: afterUndo(document.data) };
	if (validateDocument(document).ok && validateDocument(undone).ok) return;
	throw new Refusal(
		'Nothing was saved: this is too big to keep. Use fewer exercises or sets, or ask the user to edit it in the gymdrn app first.',
	);
}

async function countChange(db: D1Database, userId: string): Promise<void> {
	const now = Date.now();
	const key = `agent-changes:${userId}`;
	if (await reserveKey(db, key, now, nextUtcMidnight(now), 1, MAX_DAILY_CHANGES)) return;
	throw new Refusal(
		`Nothing was saved: agents can make ${MAX_DAILY_CHANGES} changes a day. It starts again at 00:00 UTC.`,
	);
}

/** Saves only if nothing of this person changed since `rev` and the agent may still write. */
function saveStatements(
	db: D1Database,
	agent: WritingAgent,
	rev: number,
	document: AgentDocument,
): D1PreparedStatement[] {
	return [
		// `rev` can't be null, so a wrong guess stops both statements.
		db
			.prepare(
				`UPDATE users
				 SET rev = CASE
				   WHEN rev = ? AND EXISTS (
				     SELECT 1 FROM agents WHERE id = ? AND user_id = ? AND can_write = 1
				   )
				   THEN rev + 1
				   ELSE NULL
				 END
				 WHERE id = ?`,
			)
			.bind(rev, agent.id, agent.userId, agent.userId),
		db
			.prepare(
				`INSERT INTO records (user_id, kind, id, seq, data)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT (user_id, kind, id) DO UPDATE SET
				   seq = excluded.seq,
				   data = excluded.data`,
			)
			.bind(agent.userId, document.kind, document.data.id, rev + 1, JSON.stringify(document)),
	];
}

/** Whether the person's data changed in the meantime. */
async function lostRace(db: D1Database, agent: WritingAgent, rev: number): Promise<boolean> {
	const row = await db
		.prepare(
			`SELECT rev FROM users
			 WHERE id = ? AND EXISTS (
			   SELECT 1 FROM agents WHERE id = ? AND user_id = users.id AND can_write = 1
			 )`,
		)
		.bind(agent.userId, agent.id)
		.first<{ rev: number }>();
	if (!row) throw new Refusal('Nothing was saved: the user disconnected this agent.');
	return row.rev !== rev;
}

/**
 * Reads, decides and saves as if nothing else happened in between: when a phone or another agent
 * was faster, it reads and decides again. `decide` can throw a `Refusal`.
 */
export async function changeRecord<T>(
	db: D1Database,
	agent: WritingAgent,
	reads: D1PreparedStatement[],
	decide: (rows: unknown[][]) => Change<T>,
	count: RowCounter,
): Promise<T> {
	const run = async (statements: D1PreparedStatement[]) => {
		const results = await db.batch(statements);
		for (const { meta } of results) count(meta?.rows_read ?? 0);
		return results.map(({ results: rows }) => rows);
	};
	let counted = false;
	for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
		const [revRows, ...rows] = await run([
			db.prepare('SELECT rev FROM users WHERE id = ?').bind(agent.userId),
			...reads,
		]);
		const rev = (revRows?.[0] as { rev: number } | undefined)?.rev;
		if (rev === undefined) throw new Refusal('Nothing was saved: this person has no account now.');
		const { answer, save } = decide(rows);
		if (!save) return answer;
		checkSize(save);
		if (!counted) await countChange(db, agent.userId);
		counted = true;
		try {
			await run(saveStatements(db, agent, rev, save));
			return answer;
		} catch (err) {
			if (!(await lostRace(db, agent, rev))) throw err;
		}
		await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
	}
	throw new Refusal('Nothing was saved: the user’s data is changing right now. Try again.');
}
