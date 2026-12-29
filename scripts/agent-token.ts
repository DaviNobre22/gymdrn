import { mkdirSync, writeFileSync } from 'node:fs';
import { agentToken, endAgentToken } from '../worker/codes';

// A file for the same reason as in owner-code.ts.
const FILE = '.wrangler/agent-token.sql';

function save(statements: string[]): void {
	mkdirSync('.wrangler', { recursive: true });
	writeFileSync(FILE, `${statements.join('\n')}\n`);
}

if (process.argv.includes('--end')) {
	save(endAgentToken());
	console.log('The token stops working when you run this command:');
} else {
	const { token, statements } = await agentToken();
	save(statements);
	console.log(`Token: ${token}`);
	console.log('Whoever has it can read your routines and workouts. It is shown only now.');
	console.log('');
	console.log('It works only after you run this command, which saves it to the live database:');
}
console.log(`bunx wrangler d1 execute gymdrn --remote --file ${FILE}`);
console.log('');
console.log('To try it on this computer instead, use --local in place of --remote.');
