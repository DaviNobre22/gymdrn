import { expect, test, vi } from 'vitest';
import {
	createCode,
	createPerson,
	endPhone,
	listPeople,
	parseNewCode,
	parsePeople,
} from './people';

test('validates people and code payloads', () => {
	expect(
		parsePeople([
			{
				id: 'u1',
				name: 'Ana',
				isOwner: true,
				codeExpiresAt: null,
				phones: [{ id: 'p1', phone: 'iPhone', createdAt: 10, lastSeenAt: 20, current: true }],
			},
		]),
	).toHaveLength(1);
	expect(
		parsePeople([{ id: '', name: 'Ana', isOwner: false, phones: [], codeExpiresAt: null }]),
	).toBeNull();
	expect(parsePeople('nope')).toBeNull();

	expect(parseNewCode({ code: 'ABCD-EFGH-JKMN-PQRS', expiresAt: 1234 })).toEqual({
		code: 'ABCD-EFGH-JKMN-PQRS',
		expiresAt: 1234,
	});
	expect(parseNewCode({ code: '', expiresAt: 1234 })).toBeNull();
	expect(parseNewCode({ code: 'ABCD', expiresAt: -1 })).toBeNull();
});

test('reads the agents of each person, the one used last first', async () => {
	const person = { id: 'u1', name: 'Ana', isOwner: true, phones: [], codeExpiresAt: null };
	const agent = (id: string, lastSeenAt: number) => ({
		id,
		name: 'Claude',
		createdAt: 1,
		lastSeenAt,
	});
	const data = [{ ...person, agents: [agent('old', 10), agent('new', 30)] }];
	const result = await listPeople({ call: vi.fn().mockResolvedValue({ ok: true, data }) });
	expect(result.ok && result.data[0]?.agents).toEqual([agent('new', 30), agent('old', 10)]);

	expect(parsePeople([person])?.[0]?.agents, 'a server from before agents').toEqual([]);
	for (const agents of [
		null,
		{},
		[null],
		[{ ...agent('', 1) }],
		[{ ...agent('a', 1), name: 5 }],
		[agent('a', -1)],
	]) {
		expect(parsePeople([{ ...person, agents }]), JSON.stringify(agents)).toBeNull();
	}
});

test('wraps owner endpoints and fails closed on invalid server responses', async () => {
	const call = vi.fn();
	const caller = { call };

	call.mockResolvedValueOnce({ ok: true, data: { bad: true } });
	expect(await listPeople(caller)).toEqual({ ok: false, error: 'failed' });

	call.mockResolvedValueOnce({
		ok: true,
		data: { code: 'ABCD-EFGH-JKMN-PQRS', expiresAt: 999 },
	});
	expect(await createPerson(caller, 'id-1', 'Bia')).toEqual({
		ok: true,
		data: { code: 'ABCD-EFGH-JKMN-PQRS', expiresAt: 999 },
	});
	expect(call).toHaveBeenLastCalledWith('POST', '/api/people', { id: 'id-1', name: 'Bia' });

	call.mockResolvedValueOnce({
		ok: true,
		data: { code: 'WXYZ-1234-5678-9ABC', expiresAt: 1000 },
	});
	expect(await createCode(caller, 'a/b')).toEqual({
		ok: true,
		data: { code: 'WXYZ-1234-5678-9ABC', expiresAt: 1000 },
	});
	expect(call).toHaveBeenLastCalledWith('POST', '/api/people/a%2Fb/codes');

	call.mockResolvedValueOnce({ ok: true, data: undefined });
	expect(await endPhone(caller, 'p/1')).toEqual({ ok: true, data: undefined });
	expect(call).toHaveBeenLastCalledWith('DELETE', '/api/phones/p%2F1');

	call.mockResolvedValueOnce({ ok: false, error: 'offline' });
	expect(await listPeople(caller)).toEqual({ ok: false, error: 'offline' });
});

test('lists this phone first, then the ones used last', async () => {
	const phone = (id: string, lastSeenAt: number, current = false) => ({
		id,
		phone: 'Android',
		createdAt: 1,
		lastSeenAt,
		current,
	});
	const phones = [phone('old', 10), phone('new', 30), phone('this', 20, true)];
	const data = [{ id: 'u1', name: 'Ana', isOwner: true, codeExpiresAt: null, phones }];
	const result = await listPeople({ call: vi.fn().mockResolvedValue({ ok: true, data }) });
	expect(result.ok && result.data[0]?.phones.map(({ id }) => id)).toEqual(['this', 'new', 'old']);
});
