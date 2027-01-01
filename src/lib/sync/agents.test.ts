import { expect, test, vi } from 'vitest';
import { answerRequest, arrived, dayText, endAgent, listAgents, lookUpNumber } from './agents';

const agent = (id: string, createdAt: number, name = 'Claude') => ({
	id,
	name,
	createdAt,
	lastSeenAt: createdAt,
});
const answering = (data: unknown) => ({ call: vi.fn().mockResolvedValue({ ok: true, data }) });

test('lists the agents, the newest first, and refuses an answer that makes no sense', async () => {
	const caller = answering([agent('old', 10), { ...agent('new', 30), requestId: 'r' }]);
	const result = await listAgents(caller);
	expect(result.ok && result.data[0]?.requestId).toBe('r');
	expect(result.ok && result.data.map(({ id }) => id)).toEqual(['new', 'old']);
	expect(caller.call).toHaveBeenCalledWith('GET', '/api/agents');
	for (const data of [null, {}, [null], [{ ...agent('a', 1), name: 5 }], [agent('', 1)]]) {
		expect(await listAgents(answering(data))).toEqual({ ok: false, error: 'failed' });
	}
});

test('looks up a number, answers it and ends an agent', async () => {
	const request = { id: 'r/1', app: 'Claude', expiresAt: 5 };
	const looking = answering(request);
	expect(await lookUpNumber(looking, '482 915')).toEqual({ ok: true, data: request });
	expect(looking.call).toHaveBeenCalledWith('POST', '/api/agents/requests', { number: '482 915' });
	for (const data of [
		null,
		{ ...request, id: '' },
		{ ...request, app: 1 },
		{ ...request, expiresAt: 'x' },
	]) {
		expect(await lookUpNumber(answering(data), '1')).toEqual({ ok: false, error: 'failed' });
	}
	const caller = answering(undefined);
	expect(await answerRequest(caller, 'r/1', 'approve')).toEqual({ ok: true, data: undefined });
	await answerRequest(caller, 'r/1', 'refuse');
	await endAgent(caller, 'a/1');
	expect(caller.call.mock.calls).toEqual([
		['POST', '/api/agents/requests/r%2F1/approve', { canWrite: true }],
		['POST', '/api/agents/requests/r%2F1/refuse'],
		['DELETE', '/api/agents/a%2F1'],
	]);
	const error = { ok: false as const, error: 'code' as const };
	expect(await lookUpNumber({ call: vi.fn().mockResolvedValue(error) }, '1')).toEqual(error);
});

test('an approved agent arrived only if it came from this very request', () => {
	const request = { id: 'r', app: 'Claude', expiresAt: 5 };
	expect(arrived([agent('a', 9)], request), 'the same app, from nobody knows where').toBe(false);
	const other = { ...agent('a', 9), requestId: 'q' };
	expect(arrived([other], request), 'the same app on another computer').toBe(false);
	expect(arrived([other, { ...agent('b', 9), requestId: 'r' }], request)).toBe(true);
});

test('says the day the way people do', () => {
	const now = new Date(2026, 11, 30, 0, 30).getTime();
	const at = (year: number, month: number, day: number, hour = 23) =>
		new Date(year, month - 1, day, hour).getTime();
	expect(dayText(at(2026, 12, 30, 0), 'en', now)).toBe('today');
	expect(dayText(now + 60_000, 'en', now), 'a server clock ahead').toBe('today');
	expect(dayText(at(2026, 12, 31, 1), 'en', now), 'ahead, past midnight').toBe('today');
	expect(dayText(at(2026, 12, 29), 'en', now), 'an hour and a half ago').toBe('yesterday');
	expect(dayText(at(2026, 12, 20), 'en', now)).toBe('Dec 20');
	expect(dayText(at(2025, 12, 20), 'en', now)).toBe('Dec 20, 2025');
	expect(dayText(at(2026, 12, 30, 0), 'pt', now)).toBe('hoje');
	expect(dayText(at(2026, 12, 29), 'pt', now)).toBe('ontem');
	expect(dayText(at(2026, 12, 20), 'pt', now)).toMatch(/^em 20 (de )?dez/);
});
