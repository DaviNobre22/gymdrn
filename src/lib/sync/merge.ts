import type { SharedRoutine, SharedSet, SharedWorkout, SyncDocument } from './protocol';

/** JSON text that does not depend on object key order. */
function stableJson(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map((item) => (item === undefined ? 'null' : stableJson(item))).join(',')}]`;
	}
	if (value && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		const pairs: string[] = [];
		for (const key of Object.keys(record).sort()) {
			const entry = record[key];
			if (entry !== undefined) pairs.push(`${JSON.stringify(key)}:${stableJson(entry)}`);
		}
		return `{${pairs.join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

function newer<T extends { updatedAt: number }>(a: T, b: T): T {
	if (a === b) return a;
	if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
	// Almost always the same thing seen again: sorting every key would cost far more.
	if (JSON.stringify(a) === JSON.stringify(b)) return a;
	return stableJson(a) >= stableJson(b) ? a : b;
}

function mergeWorkout(a: SharedWorkout, b: SharedWorkout): SharedWorkout {
	const { sets: aSets, name: aName, namedAt: aNamedAt, ...aRest } = a;
	const { sets: bSets, name: bName, namedAt: bNamedAt, ...bRest } = b;
	const byId = new Map<string, SharedSet>();
	for (const set of aSets) {
		const prev = byId.get(set.id);
		byId.set(set.id, prev ? newer(prev, set) : set);
	}
	for (const set of bSets) {
		const prev = byId.get(set.id);
		byId.set(set.id, prev ? newer(prev, set) : set);
	}
	const sets = [...byId.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
	// By itself, because changing a set moves the workout's `updatedAt` as well.
	const isA = aNamedAt === bNamedAt ? aName >= bName : aNamedAt > bNamedAt;
	const named = isA ? { name: aName, namedAt: aNamedAt } : { name: bName, namedAt: bNamedAt };
	return { ...newer(aRest, bRest), ...named, sets };
}

/** Its place in the list and all the rest win separately: a move touches several routines at once. */
function mergeRoutine(a: SharedRoutine, b: SharedRoutine): SharedRoutine {
	const { order: aOrder, orderedAt: aOrderedAt, ...aRest } = a;
	const { order: bOrder, orderedAt: bOrderedAt, ...bRest } = b;
	const isA = aOrderedAt === bOrderedAt ? aOrder >= bOrder : aOrderedAt > bOrderedAt;
	const place = isA
		? { order: aOrder, orderedAt: aOrderedAt }
		: { order: bOrder, orderedAt: bOrderedAt };
	return { ...newer(aRest, bRest), ...place };
}

export function sameDocument(a: SyncDocument, b: SyncDocument): boolean {
	return JSON.stringify(a) === JSON.stringify(b) || stableJson(a) === stableJson(b);
}

export function merge(a: SyncDocument, b: SyncDocument): SyncDocument {
	if (a.kind === 'workouts' && b.kind === 'workouts') {
		return { kind: 'workouts', data: mergeWorkout(a.data, b.data) };
	}
	if (a.kind === 'routines' && b.kind === 'routines') {
		return { kind: 'routines', data: mergeRoutine(a.data, b.data) };
	}
	if (a.kind === 'customExercises' && b.kind === 'customExercises') {
		return newer(a.data, b.data) === a.data ? a : b;
	}
	throw new Error('Cannot merge documents of different kinds');
}
