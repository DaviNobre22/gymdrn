import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { APIRequestContext } from '@playwright/test';
import type { Account, NewCode, Person, SyncResponse } from '../../src/lib/sync/protocol';
import { ownerCode } from '../../worker/codes';

const run = promisify(execFile);

/** On this computer's database, the one `bun run preview` uses. */
async function execute(sql: string): Promise<void> {
	await run(process.execPath, [
		'node_modules/wrangler/bin/wrangler.js',
		...['d1', 'execute', 'gymdrn', '--local', '--yes', '--command', sql],
	]);
}

/** A code for the owner. Also forgets earlier tries, which all come from this computer. */
export async function newOwnerCode(): Promise<string> {
	const { code, statements } = await ownerCode();
	await execute(['DELETE FROM attempts', ...statements].join(';'));
	return code;
}

/** The owner as another client, to prepare and to check what the screens do. */
export async function ownerApi(request: APIRequestContext) {
	const signIn = async (code: string) => {
		const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
		const response = await request.post('/api/sign-in', { data: { code, token, phone: 'Test' } });
		if (!response.ok()) throw new Error(`Sign-in: ${response.status()}`);
		return { token, account: (await response.json()) as Account };
	};
	const { token } = await signIn(await newOwnerCode());
	const headers = { Authorization: `Bearer ${token}` };
	const newCode = async (id: string) => {
		const response = await request.post(`/api/people/${id}/codes`, { headers });
		return ((await response.json()) as NewCode).code;
	};
	return {
		async invite(name: string) {
			const id = crypto.randomUUID();
			const response = await request.post('/api/people', { headers, data: { id, name } });
			return { id, code: ((await response.json()) as NewCode).code };
		},
		newCode,
		async people() {
			return (await (await request.get('/api/people', { headers })).json()) as Person[];
		},
		async endPhones(id: string) {
			const person = (await this.people()).find((one) => one.id === id);
			for (const phone of person?.phones ?? []) {
				await request.delete(`/api/phones/${phone.id}`, { headers });
			}
		},
		/** What a new phone of this person would get. */
		async saved(id: string) {
			const phone = await signIn(await newCode(id));
			const documents: SyncResponse['documents'] = [];
			for (let cursor = 0, more = true; more; ) {
				const response = await request.post('/api/sync', {
					headers: { Authorization: `Bearer ${phone.token}` },
					data: { cursor, documents: [] },
				});
				const page = (await response.json()) as SyncResponse;
				documents.push(...page.documents);
				({ cursor, more } = page);
			}
			return documents;
		},
		/** A phone of this person's that can only be asked, not seen. */
		signIn,
	};
}
