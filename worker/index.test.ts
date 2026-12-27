import { expect, test } from 'vitest';
import app from './index';

test('health answers', async () => {
	const response = await app.request('/api/health');
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ ok: true });
});
