import type { SharedSet, SharedWorkout, SyncDocument } from './protocol';

/** JSON text that does not depend on object key order. */
export function stableJson(value: unknown): string {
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
	if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
	return stableJson(a) >= stableJson(b) ? a : b;
}

function mergeWorkout(a: SharedWorkout, b: SharedWorkout): SharedWorkout {
	const { sets: aSets, ...aRest } = a;
	const { sets: bSets, ...bRest } = b;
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
	return { ...newer(aRest, bRest), sets };
}

export function merge(a: SyncDocument, b: SyncDocument): SyncDocument {
	if (a.kind === 'workouts' && b.kind === 'workouts') {
		return { kind: 'workouts', data: mergeWorkout(a.data, b.data) };
	}
	if (a.kind === 'routines' && b.kind === 'routines') {
		return newer(a.data, b.data) === a.data ? a : b;
	}
	if (a.kind === 'customExercises' && b.kind === 'customExercises') {
		return newer(a.data, b.data) === a.data ? a : b;
	}
	throw new Error('Cannot merge documents of different kinds');
}
