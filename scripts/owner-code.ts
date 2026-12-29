import { CODE_TTL_MS, ownerCode } from '../worker/codes';

const { code, statements } = await ownerCode();
const expires = new Date(Date.now() + CODE_TTL_MS).toISOString();
const sql = statements.join(' ');

console.log(`Owner code: ${code}`);
console.log(`Expires at: ${expires}`);
console.log('');
console.log('Run this command to save it to the live database:');
console.log(`bunx wrangler d1 execute gymdrn --remote --command "${sql}"`);
console.log('');
console.log('To try it on this computer instead, use --local in place of --remote.');
