import type { CallResult, Engine } from './engine';
import type { ApiError, ConnectedAgent, NewCode, Person, Phone } from './protocol';

export type PeopleResult<T> =
	{ ok: true; data: T } | { ok: false; error: ApiError | 'offline' | 'failed' };

export type Caller = Pick<Engine, 'call'>;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTimestamp(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parsePhone(raw: unknown): Phone | null {
	if (!isRecord(raw)) return null;
	const { id, phone, createdAt, lastSeenAt, current } = raw;
	if (typeof id !== 'string' || id.length === 0) return null;
	if (typeof phone !== 'string') return null;
	if (!isTimestamp(createdAt) || !isTimestamp(lastSeenAt)) return null;
	if (typeof current !== 'boolean') return null;
	return { id, phone, createdAt, lastSeenAt, current };
}

export function parseAgent(raw: unknown): ConnectedAgent | null {
	if (!isRecord(raw)) return null;
	const { id, name, createdAt, lastSeenAt, requestId, canWrite } = raw;
	if (typeof id !== 'string' || id.length === 0) return null;
	if (typeof name !== 'string') return null;
	if (!isTimestamp(createdAt) || !isTimestamp(lastSeenAt)) return null;
	const known = typeof canWrite === 'boolean' ? { canWrite } : {};
	const agent = { id, name, createdAt, lastSeenAt, ...known };
	return typeof requestId === 'string' ? { ...agent, requestId } : agent;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #59
export function parsePeople(raw: unknown): Person[] | null {
	if (!Array.isArray(raw)) return null;
	const people: Person[] = [];
	for (const item of raw) {
		if (!isRecord(item)) return null;
		const { id, name, isOwner, phones, agents, codeExpiresAt } = item;
		if (typeof id !== 'string' || id.length === 0) return null;
		if (typeof name !== 'string') return null;
		if (typeof isOwner !== 'boolean') return null;
		if (!Array.isArray(phones)) return null;
		if (codeExpiresAt !== null && !isTimestamp(codeExpiresAt)) return null;
		const parsedPhones: Phone[] = [];
		for (const rawPhone of phones) {
			const parsed = parsePhone(rawPhone);
			if (!parsed) return null;
			parsedPhones.push(parsed);
		}
		const parsedAgents: ConnectedAgent[] = [];
		if (agents !== undefined) {
			if (!Array.isArray(agents)) return null;
			for (const rawAgent of agents) {
				const parsed = parseAgent(rawAgent);
				if (!parsed) return null;
				parsedAgents.push(parsed);
			}
		}
		people.push({ id, name, isOwner, phones: parsedPhones, agents: parsedAgents, codeExpiresAt });
	}
	return people;
}

export function parseNewCode(raw: unknown): NewCode | null {
	if (!isRecord(raw)) return null;
	const { code, expiresAt } = raw;
	if (typeof code !== 'string' || code.length === 0) return null;
	if (!isTimestamp(expiresAt)) return null;
	return { code, expiresAt };
}

export function unwrap<T>(result: CallResult, parse: (raw: unknown) => T | null): PeopleResult<T> {
	if (!result.ok) return result;
	const data = parse(result.data);
	if (data === null) return { ok: false, error: 'failed' };
	return { ok: true, data };
}

/** With this phone first, then the ones used last. */
export async function listPeople(caller: Caller): Promise<PeopleResult<Person[]>> {
	const result = unwrap(await caller.call('GET', '/api/people'), parsePeople);
	if (!result.ok) return result;
	for (const { phones, agents } of result.data) {
		phones.sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt);
		agents.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
	}
	return result;
}

export async function createPerson(
	caller: Caller,
	id: string,
	name: string,
): Promise<PeopleResult<NewCode>> {
	return unwrap(await caller.call('POST', '/api/people', { id, name }), parseNewCode);
}

export async function createCode(caller: Caller, userId: string): Promise<PeopleResult<NewCode>> {
	return unwrap(
		await caller.call('POST', `/api/people/${encodeURIComponent(userId)}/codes`),
		parseNewCode,
	);
}

export async function endPhone(caller: Caller, phoneId: string): Promise<PeopleResult<void>> {
	const result = await caller.call('DELETE', `/api/phones/${encodeURIComponent(phoneId)}`);
	if (!result.ok) return result;
	return { ok: true, data: undefined };
}
