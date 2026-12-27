import { expect, test } from 'vitest';
import app from './index';

const env = { ASSETS: { fetch: async () => new Response('shell') } as unknown as Fetcher };
const navigate = { headers: { 'Sec-Fetch-Mode': 'navigate' } };

test('health answers', async () => {
	const response = await app.request('/api/health', {}, env);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ ok: true });
});

test('a page address opens the app', async () => {
	const response = await app.request('/history/123', navigate, env);
	expect(await response.text()).toBe('shell');
});

// A phone installing during a deploy would otherwise save the page as if it were the code.
test('a missing file is a 404, never the app page', async () => {
	expect((await app.request('/_app/immutable/gone.js', {}, env)).status).toBe(404);
	expect((await app.request('/_app/immutable/gone.js', navigate, env)).status).toBe(404);
});

test('an unknown API address is a 404, even when opened as a page', async () => {
	expect((await app.request('/api/unknown', navigate, env)).status).toBe(404);
});
