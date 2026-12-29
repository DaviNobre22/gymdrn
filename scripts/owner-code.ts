import { mkdirSync, writeFileSync } from 'node:fs';
import { CODE_TTL_MS, ownerCode } from '../worker/codes';

// A file, because bunx on Windows drops the quotes that SQL in the command itself would need.
const FILE = '.wrangler/owner-code.sql';

const { code, statements } = await ownerCode();
const expires = new Date(Date.now() + CODE_TTL_MS).toISOString();
mkdirSync('.wrangler', { recursive: true });
writeFileSync(FILE, `${statements.join('\n')}\n`);

console.log(`Owner code: ${code}`);
console.log(`Expires at: ${expires}`);
console.log('');
console.log('The code works only after you run this command, which saves it to the live database:');
console.log(`bunx wrangler d1 execute gymdrn --remote --file ${FILE}`);
console.log('');
console.log('To try it on this computer instead, use --local in place of --remote.');
