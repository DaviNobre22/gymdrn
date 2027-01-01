import { type DocumentKind, MAX_DOCUMENT_BYTES, type SyncDocument } from '../src/lib/sync/protocol';

const MAX_TIME = 8.64e15;
const MAX_ID_LENGTH = 100;
const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function own(obj: Record<string, unknown>, key: string): unknown {
	return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function isId(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

function isString(value: unknown): value is string {
	return typeof value === 'string';
}

function isBool(value: unknown): value is boolean {
	return typeof value === 'boolean';
}

function isFiniteNum(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

function isNullableNum(value: unknown): value is number | null {
	return value === null || isFiniteNum(value);
}

function isTime(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_TIME;
}

function isNullableTime(value: unknown): value is number | null {
	return value === null || isTime(value);
}

function isKind(value: unknown): value is 'weight' | 'reps' | 'time' {
	return value === 'weight' || value === 'reps' || value === 'time';
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(isString);
}

function isSharedSet(value: unknown): boolean {
	return (
		isRecord(value) &&
		isId(own(value, 'id')) &&
		isId(own(value, 'exerciseId')) &&
		isFiniteNum(own(value, 'order')) &&
		isKind(own(value, 'kind')) &&
		isNullableNum(own(value, 'weight')) &&
		isNullableNum(own(value, 'reps')) &&
		isNullableNum(own(value, 'seconds')) &&
		isNullableTime(own(value, 'doneAt')) &&
		isTime(own(value, 'updatedAt')) &&
		isBool(own(value, 'deleted'))
	);
}

function isWorkout(data: Record<string, unknown>): boolean {
	const finishedAt = own(data, 'finishedAt');
	const sets = own(data, 'sets');
	if (
		!isId(own(data, 'id')) ||
		!isString(own(data, 'name')) ||
		!isTime(own(data, 'startedAt')) ||
		!isTime(finishedAt) ||
		finishedAt <= 0 ||
		!isStringArray(own(data, 'exerciseIds')) ||
		!isTime(own(data, 'updatedAt')) ||
		!isTime(own(data, 'namedAt')) ||
		!isBool(own(data, 'deleted')) ||
		!Array.isArray(sets)
	) {
		return false;
	}
	const seen = new Set<string>();
	for (const set of sets) {
		if (!isSharedSet(set)) return false;
		const id = (set as Record<string, unknown>).id as string;
		if (seen.has(id)) return false;
		seen.add(id);
	}
	return true;
}

function isRoutineSet(value: unknown): boolean {
	return (
		isRecord(value) &&
		isKind(own(value, 'kind')) &&
		isNullableNum(own(value, 'weight')) &&
		isNullableNum(own(value, 'reps')) &&
		isNullableNum(own(value, 'seconds'))
	);
}

function isRoutineExercise(value: unknown): boolean {
	if (!isRecord(value)) return false;
	const sets = own(value, 'sets');
	return isId(own(value, 'exerciseId')) && Array.isArray(sets) && sets.every(isRoutineSet);
}

function isRoutineVersion(data: Record<string, unknown>): boolean {
	const exercises = own(data, 'exercises');
	return (
		isString(own(data, 'name')) &&
		Array.isArray(exercises) &&
		exercises.every(isRoutineExercise) &&
		isTime(own(data, 'updatedAt')) &&
		isBool(own(data, 'deleted'))
	);
}

/** Anything else would make a merge drop the version on screen, or the person's own. */
function isAgentChange(value: unknown, updatedAt: unknown): boolean {
	if (value === undefined) return true;
	if (!isRecord(value)) return false;
	const times = own(value, 'times');
	const mine = own(value, 'mine');
	const undone = own(value, 'undone');
	return (
		isString(own(value, 'name')) &&
		(undone === undefined || undone === true) &&
		Array.isArray(times) &&
		times.every(isTime) &&
		isTime(updatedAt) &&
		times.includes(updatedAt) &&
		isRecord(mine) &&
		isRoutineVersion(mine) &&
		(own(mine, 'updatedAt') as number) < updatedAt
	);
}

function isRoutine(data: Record<string, unknown>): boolean {
	return (
		isId(own(data, 'id')) &&
		isFiniteNum(own(data, 'order')) &&
		isTime(own(data, 'orderedAt')) &&
		isRoutineVersion(data) &&
		isAgentChange(own(data, 'agent'), own(data, 'updatedAt'))
	);
}

function isCustomExercise(data: Record<string, unknown>): boolean {
	const equipment = own(data, 'equipment');
	return (
		isId(own(data, 'id')) &&
		isString(own(data, 'name')) &&
		isKind(own(data, 'kind')) &&
		(equipment === null || isString(equipment)) &&
		isStringArray(own(data, 'primaryMuscles')) &&
		isStringArray(own(data, 'secondaryMuscles')) &&
		isString(own(data, 'notes')) &&
		isTime(own(data, 'updatedAt')) &&
		isBool(own(data, 'deleted'))
	);
}

function fitsDocumentLimit(text: string): boolean {
	if (text.length * 3 <= MAX_DOCUMENT_BYTES) return true;
	return encoder.encode(text).byteLength <= MAX_DOCUMENT_BYTES;
}

export type ValidationResult =
	{ ok: true; document: SyncDocument } | { ok: false; kind: DocumentKind; id: string };

export function validateDocument(raw: unknown): ValidationResult {
	const kind = (
		isRecord(raw) && typeof own(raw, 'kind') === 'string' ? own(raw, 'kind') : ''
	) as DocumentKind;
	const rawData = isRecord(raw) ? own(raw, 'data') : undefined;
	const id =
		isRecord(rawData) && typeof own(rawData, 'id') === 'string'
			? (own(rawData, 'id') as string)
			: '';

	if (!isRecord(raw) || !isRecord(rawData)) return { ok: false, kind, id };

	let valid = false;
	if (kind === 'workouts') valid = isWorkout(rawData);
	else if (kind === 'routines') valid = isRoutine(rawData);
	else if (kind === 'customExercises') valid = isCustomExercise(rawData);

	if (!valid || !fitsDocumentLimit(JSON.stringify(raw))) {
		return { ok: false, kind, id };
	}
	return { ok: true, document: raw as SyncDocument };
}
