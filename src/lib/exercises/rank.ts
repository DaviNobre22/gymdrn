/** Each older workout counts this much of the one after it, so a new routine takes over in weeks. */
const FADE = 0.95;

/**
 * The exercises done in `workouts` (the last one first), the likeliest next pick first: done often,
 * lately, and together with what is in `current`. The ones already in `current` come last.
 */
export function rankUsed(
	workouts: readonly (readonly string[])[],
	current: readonly string[],
): string[] {
	const chosen = new Set(current);
	const scores = new Map<string, number>();
	let weight = 1;
	for (const ids of workouts) {
		const shared = ids.filter((id) => chosen.has(id)).length;
		for (const id of ids) scores.set(id, (scores.get(id) ?? 0) + weight * (1 + 4 * shared));
		weight *= FADE;
	}
	return [...scores]
		.sort(([a, x], [b, y]) => Number(chosen.has(a)) - Number(chosen.has(b)) || y - x)
		.map(([id]) => id);
}
