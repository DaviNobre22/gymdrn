import type { Kind, WorkoutSet } from '#lib/db/types.ts';

export interface Point {
	workoutId: string;
	at: number;
	value: number;
	set: WorkoutSet;
}

export type RecordName = 'weight' | 'oneRepMax' | 'reps' | 'time';

export interface PersonalRecord {
	name: RecordName;
	value: number;
	set: WorkoutSet;
}

export type TimeRange = '3m' | '1y' | 'all';

const DAY_MS = 86_400_000;
const RANGE_DAYS: Record<Exclude<TimeRange, 'all'>, number> = {
	'3m': 90,
	'1y': 365,
};

export interface Progress {
	kind: Kind;
	points: Point[];
	oneRepMaxPoints: Point[];
	records: PersonalRecord[];
}

function isUsable(set: WorkoutSet): boolean {
	if (set.deletedAt !== null || set.doneAt === null) return false;
	if (set.kind === 'weight') {
		return (
			set.weight !== null &&
			Number.isFinite(set.weight) &&
			set.reps !== null &&
			Number.isFinite(set.reps)
		);
	}
	if (set.kind === 'reps') return set.reps !== null && Number.isFinite(set.reps);
	return set.seconds !== null && Number.isFinite(set.seconds);
}

function setValue(set: WorkoutSet): number {
	if (set.kind === 'weight') return set.weight ?? 0;
	if (set.kind === 'reps') return set.reps ?? 0;
	return set.seconds ?? 0;
}

function earlier(a: WorkoutSet, b: WorkoutSet): boolean {
	const diff = (a.doneAt ?? 0) - (b.doneAt ?? 0);
	return diff !== 0 ? diff < 0 : a.id.localeCompare(b.id) < 0;
}

/** True when `candidate` beats `current` for the given set type. */
function beats(candidate: WorkoutSet, current: WorkoutSet, kind: Kind): boolean {
	if (kind === 'weight') {
		const wDiff = (candidate.weight ?? 0) - (current.weight ?? 0);
		if (wDiff !== 0) return wDiff > 0;
		const rDiff = (candidate.reps ?? 0) - (current.reps ?? 0);
		if (rDiff !== 0) return rDiff > 0;
		return earlier(candidate, current);
	}
	const diff = setValue(candidate) - setValue(current);
	return diff !== 0 ? diff > 0 : earlier(candidate, current);
}

function oneRepMaxOf(set: WorkoutSet): number | null {
	const weight = set.weight ?? 0;
	const reps = set.reps ?? 0;
	if (weight <= 0 || reps < 1 || reps > 12) return null;
	// One rep is the weight itself; Epley is unreliable above 12 reps.
	return reps === 1 ? weight : weight * (1 + reps / 30);
}

function isBetterEstimate(
	estimate: number,
	set: WorkoutSet,
	current: { value: number; set: WorkoutSet } | undefined,
): boolean {
	return (
		!current ||
		estimate > current.value ||
		(estimate === current.value && earlier(set, current.set))
	);
}

/** Keeps points within the requested window ending at `now`. */
export function filterByRange(
	points: readonly Point[],
	range: TimeRange,
	now = Date.now(),
): Point[] {
	if (range === 'all') return [...points];
	const cutoff = now - RANGE_DAYS[range] * DAY_MS;
	return points.filter((point) => point.at >= cutoff);
}

/** Works out chart points and personal records from the live done sets of one exercise. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
export function progressOf(sets: readonly WorkoutSet[], kind: Kind): Progress | null {
	const usable = sets.filter(isUsable);
	if (usable.length === 0) return null;

	// Use the exercise's current type if any done sets have it, else the newest done set's type.
	let activeKind: Kind = kind;
	if (!usable.some((set) => set.kind === kind)) {
		let newest = usable[0];
		for (let i = 1; i < usable.length; i++) {
			const candidate = usable[i];
			if (newest && candidate && earlier(newest, candidate)) newest = candidate;
		}
		if (newest) activeKind = newest.kind;
	}

	const filtered = usable.filter((set) => set.kind === activeKind);
	if (filtered.length === 0) return null;

	const first = filtered[0];
	if (!first) return null;

	let best = first;
	let bestMax: { value: number; set: WorkoutSet } | undefined;
	const byWorkout = new Map<string, WorkoutSet>();
	const oneRepMaxByWorkout = new Map<string, { value: number; set: WorkoutSet }>();

	for (const set of filtered) {
		if (beats(set, best, activeKind)) best = set;

		if (activeKind === 'weight') {
			const estimate = oneRepMaxOf(set);
			if (estimate !== null) {
				if (isBetterEstimate(estimate, set, bestMax)) {
					bestMax = { value: estimate, set };
				}
				if (isBetterEstimate(estimate, set, oneRepMaxByWorkout.get(set.workoutId))) {
					oneRepMaxByWorkout.set(set.workoutId, { value: estimate, set });
				}
			}
		}

		const current = byWorkout.get(set.workoutId);
		if (!current || beats(set, current, activeKind)) {
			byWorkout.set(set.workoutId, set);
		}
	}

	const records: PersonalRecord[] = [{ name: activeKind, value: setValue(best), set: best }];
	if (bestMax) {
		records.push({ name: 'oneRepMax', value: bestMax.value, set: bestMax.set });
	}

	const points: Point[] = [];
	for (const set of byWorkout.values()) {
		points.push({
			workoutId: set.workoutId,
			at: set.doneAt ?? 0,
			value: setValue(set),
			set,
		});
	}
	points.sort((a, b) => a.at - b.at || a.workoutId.localeCompare(b.workoutId));

	const oneRepMaxPoints: Point[] = [];
	for (const entry of oneRepMaxByWorkout.values()) {
		oneRepMaxPoints.push({
			workoutId: entry.set.workoutId,
			at: entry.set.doneAt ?? 0,
			value: entry.value,
			set: entry.set,
		});
	}
	oneRepMaxPoints.sort((a, b) => a.at - b.at || a.workoutId.localeCompare(b.workoutId));

	return { kind: activeKind, points, oneRepMaxPoints, records };
}
