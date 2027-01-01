import type { Language } from '#lib/i18n/language.ts';
import {
	type Caller,
	isRecord,
	isTimestamp,
	type PeopleResult,
	parseAgent,
	unwrap,
} from './people';
import type { AgentRequest, ConnectedAgent } from './protocol';

const DAY_MS = 24 * 60 * 60 * 1000;

const relativeFormatters: Record<Language, Intl.RelativeTimeFormat> = {
	en: new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' }),
	pt: new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' }),
};

const dayFormatters: Record<Language, Intl.DateTimeFormat> = {
	en: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }),
	pt: new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' }),
};

const dayYearFormatters: Record<Language, Intl.DateTimeFormat> = {
	en: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
	pt: new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }),
};

function parseAgents(raw: unknown): ConnectedAgent[] | null {
	if (!Array.isArray(raw)) return null;
	const agents: ConnectedAgent[] = [];
	for (const item of raw) {
		const parsed = parseAgent(item);
		if (!parsed) return null;
		agents.push(parsed);
	}
	return agents;
}

function parseAgentRequest(raw: unknown): AgentRequest | null {
	if (!isRecord(raw)) return null;
	const { id, app, expiresAt } = raw;
	if (typeof id !== 'string' || id.length === 0) return null;
	if (typeof app !== 'string' || app.length === 0) return null;
	if (!isTimestamp(expiresAt)) return null;
	return { id, app, expiresAt };
}

function startOfDayUtc(date: Date): number {
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Newest connected first. */
export async function listAgents(caller: Caller): Promise<PeopleResult<ConnectedAgent[]>> {
	const result = unwrap(await caller.call('GET', '/api/agents'), parseAgents);
	if (!result.ok) return result;
	result.data.sort((a, b) => b.createdAt - a.createdAt);
	return result;
}

export async function lookUpNumber(
	caller: Caller,
	number: string,
): Promise<PeopleResult<AgentRequest>> {
	return unwrap(await caller.call('POST', '/api/agents/requests', { number }), parseAgentRequest);
}

export async function answerRequest(
	caller: Caller,
	id: string,
	answer: 'approve' | 'refuse',
): Promise<PeopleResult<void>> {
	const result = await caller.call(
		'POST',
		`/api/agents/requests/${encodeURIComponent(id)}/${answer}`,
		// What the approval screen says it can do.
		...(answer === 'approve' ? [{ canWrite: true }] : []),
	);
	if (!result.ok) return result;
	return { ok: true, data: undefined };
}

export async function endAgent(caller: Caller, id: string): Promise<PeopleResult<void>> {
	const result = await caller.call('DELETE', `/api/agents/${encodeURIComponent(id)}`);
	if (!result.ok) return result;
	return { ok: true, data: undefined };
}

export function arrived(agents: readonly ConnectedAgent[], request: AgentRequest): boolean {
	return agents.some((agent) => agent.requestId === request.id);
}

export function dayText(at: number, language: Language, now = Date.now()): string {
	const target = new Date(at);
	const today = new Date(now);
	const diffDays = Math.round((startOfDayUtc(target) - startOfDayUtc(today)) / DAY_MS);
	if (diffDays >= 0) return relativeFormatters[language].format(0, 'day');
	if (diffDays === -1) return relativeFormatters[language].format(-1, 'day');
	const formatter =
		target.getFullYear() === today.getFullYear() ? dayFormatters : dayYearFormatters;
	const formatted = formatter[language].format(at);
	return language === 'pt' ? `em ${formatted}` : formatted;
}

let pendingRequest: AgentRequest | null = null;

export function handOverRequest(request: AgentRequest): void {
	pendingRequest = request;
}

export function takeHandedRequest(): AgentRequest | null {
	const request = pendingRequest;
	pendingRequest = null;
	return request;
}
