const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 16;
const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{16}$/;
const AGENT_TOKEN_ID = 'test-token';
const encoder = new TextEncoder();

export const CODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function makeCode(): string {
	// Alphabet length is 32, so masking with 31 gives unbiased picks from random bytes.
	const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
	let raw = '';
	for (const byte of bytes) raw += ALPHABET[byte & 31];
	return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

export function normalizeCode(input: string): string | null {
	const cleaned = input
		.replace(/[\s-]+/g, '')
		.toUpperCase()
		.replaceAll('O', '0')
		.replaceAll('I', '1')
		.replaceAll('L', '1');
	return CODE_PATTERN.test(cleaned) ? cleaned : null;
}

export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
	const bytes = new Uint8Array(digest);
	let hex = '';
	for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
	return hex;
}

export async function hashCode(code: string): Promise<string | null> {
	const normalized = normalizeCode(code);
	return normalized ? sha256Hex(normalized) : null;
}

export async function newCode(): Promise<{ code: string; codeHash: string }> {
	const code = makeCode();
	const codeHash = await sha256Hex(code.replaceAll('-', ''));
	return { code, codeHash };
}

export async function ownerCode(): Promise<{ code: string; statements: string[] }> {
	const { code, codeHash } = await newCode();
	const now = Date.now();
	const expiresAt = now + CODE_TTL_MS;
	const statements = [
		`INSERT OR IGNORE INTO users (id, name, is_owner, rev, created_at) VALUES ('owner', 'Owner', 1, 0, ${now});`,
		`DELETE FROM invites WHERE user_id = 'owner' AND used_at IS NULL;`,
		`INSERT INTO invites (code_hash, user_id, created_at, expires_at, used_at, session_id) VALUES ('${codeHash}', 'owner', ${now}, ${expiresAt}, NULL, NULL);`,
	];
	return { code, statements };
}

/** For the owner to try an agent before there is a sign-in for them. A new one replaces the last. */
export async function agentToken(): Promise<{ token: string; statements: string[] }> {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const token = btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
	const now = Date.now();
	const statements = [
		...endAgentToken(),
		`INSERT INTO agents (id, user_id, name, token_hash, created_at, last_seen_at) VALUES ('${AGENT_TOKEN_ID}', 'owner', 'Test token', '${await sha256Hex(token)}', ${now}, ${now});`,
	];
	return { token, statements };
}

export function endAgentToken(): string[] {
	return [`DELETE FROM agents WHERE id = '${AGENT_TOKEN_ID}';`];
}
