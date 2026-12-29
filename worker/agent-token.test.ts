import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { legacy } from './test/agent';
import { type Server, startServer } from './test/server';

let server: Server;
let folder: string;
beforeAll(async () => {
	folder = mkdtempSync(join(tmpdir(), 'agent-token-'));
	server = await startServer();
}, 30_000);
afterAll(async () => {
	rmSync(folder, { recursive: true });
	await server?.stop();
});

/** What the owner does: runs the script, then the command it prints. */
async function run(...args: string[]) {
	const output = execFileSync('bun', [resolve('scripts/agent-token.ts'), ...args], {
		cwd: folder,
		encoding: 'utf8',
	});
	const command = output.split(/\r?\n/).find((line) => line.startsWith('bunx '));
	expect(command).toMatch(/^bunx wrangler d1 execute gymdrn --remote --file [\w./-]+$/);
	const sql = readFileSync(join(folder, command?.split(' ').at(-1) ?? ''), 'utf8');
	for (const statement of sql.split('\n').filter(Boolean)) await server.DB.prepare(statement).run();
	return { sql, token: /^Token: (\S+)$/m.exec(output)?.[1] ?? '' };
}

async function status(token: string) {
	const { body, headers } = legacy('tools/list');
	const response = await server.fetchApi('/mcp', {
		method: 'POST',
		headers: { ...headers, Authorization: `Bearer ${token}` },
		body: JSON.stringify(body),
	});
	return response.status;
}

test('the token works until a new one replaces it or it is ended', async () => {
	const { userId } = await server.owner();
	const other = await server.connectAgent(userId);

	const first = await run();
	expect(first.sql).not.toContain(first.token);
	expect(await status(first.token)).toBe(200);

	const second = await run();
	expect(await status(first.token)).toBe(401);
	expect(await status(second.token)).toBe(200);

	await run('--end');
	expect(await status(second.token)).toBe(401);
	expect(await status(other.token)).toBe(200);
}, 30_000);
