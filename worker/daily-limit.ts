export function nextUtcMidnight(now: number): number {
	return new Date(now).setUTCHours(24, 0, 0, 0);
}

/** Counts `amount` until `resetsAt`, unless it would pass `limit`. Gives when the count ends, or null. */
export async function reserveKey(
	db: D1Database,
	key: string,
	now: number,
	resetsAt: number,
	amount: number,
	limit: number,
): Promise<number | null> {
	const { results } = await db
		.prepare(
			`INSERT INTO attempts (key, count, resets_at)
			 VALUES (?, ?, ?)
			 ON CONFLICT(key) DO UPDATE SET
			   count = CASE WHEN resets_at <= ? THEN ? ELSE count + ? END,
			   resets_at = CASE WHEN resets_at <= ? THEN ? ELSE resets_at END
			 WHERE resets_at <= ? OR count + ? <= ?
			 RETURNING resets_at`,
		)
		.bind(key, amount, resetsAt, now, amount, amount, now, resetsAt, now, amount, limit)
		.all<{ resets_at: number }>();
	return results[0]?.resets_at ?? null;
}
