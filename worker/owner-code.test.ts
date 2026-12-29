import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { hashCode } from './codes';

// PowerShell drops the quotes around an argument on its way to bunx, so quoted SQL falls apart.
test('the printed command survives PowerShell and saves the printed code', async () => {
	const folder = mkdtempSync(join(tmpdir(), 'owner-code-'));
	try {
		const output = execFileSync('bun', [resolve('scripts/owner-code.ts')], {
			cwd: folder,
			encoding: 'utf8',
		});
		const command = output.split(/\r?\n/).find((line) => line.startsWith('bunx '));
		expect(command).toMatch(/^bunx wrangler d1 execute gymdrn --remote --file [\w./-]+$/);

		const sql = readFileSync(join(folder, command?.split(' ').at(-1) ?? ''), 'utf8');
		const code = /^Owner code: (\S+)$/m.exec(output)?.[1] ?? '';
		expect(sql).toContain(await hashCode(code));
		expect(sql).not.toContain(code);
	} finally {
		rmSync(folder, { recursive: true });
	}
});
