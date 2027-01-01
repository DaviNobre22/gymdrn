import { newId } from '#lib/db/database.ts';
import { AGENT_STEP_MS, type AgentChange, type Database, type Routine } from '#lib/db/types.ts';

/** The agent whose change the routine shows, if one can be undone. */
export function agentOf({ agent }: Routine): AgentChange | undefined {
	return agent?.undone ? undefined : agent;
}

function undo(row: Routine, { name, times, mine }: AgentChange): Routine {
	const updatedAt = Math.max(Date.now(), row.updatedAt + AGENT_STEP_MS);
	return {
		...row,
		orderedAt: row.orderedAt ?? row.updatedAt,
		name: mine.name,
		exercises: mine.exercises,
		updatedAt,
		deletedAt: mine.deleted ? updatedAt : null,
		agent: { name, times: [...times, updatedAt], mine, undone: true },
	};
}

/**
 * Takes back what the agent did to the routine as last read. Not saved as an edit of the person: one
 * they made on a phone that hasn't sent it yet is newer than what this brings back, and has to win.
 * Writes nothing when the routine has changed, and gives what the phone has now.
 */
export async function undoAgentChange(
	db: Database,
	seen: Routine,
): Promise<{ undone?: Routine; fresh?: Routine }> {
	const result = await db.transact(
		['routines', 'outbox'],
		'readwrite',
		{ durability: 'strict' },
		async (tx, done) => {
			const store = tx.objectStore('routines');
			const row = (await store.get(seen.id)) as Routine | undefined;
			if (!row || row.deletedAt !== null) return {};
			const agent = agentOf(row);
			const same = row.updatedAt === seen.updatedAt && row.received === seen.received;
			if (!same || !agent) return { fresh: row };
			const undone = undo(row, agent);
			const change = { kind: 'routines', id: row.id, change: newId() };
			await Promise.all([store.put(undone), tx.objectStore('outbox').put(change), done]);
			return { undone };
		},
	);
	if (result.undone) db.onSaved?.();
	return result;
}
