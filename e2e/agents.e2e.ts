import { devices, expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { tooWide } from './support/layout';
import { ownerApi } from './support/server';

const CALLBACK = 'http://localhost:3118/callback';
const address = (more: Record<string, string> = {}) =>
	`/api/oauth/authorize?${new URLSearchParams({
		response_type: 'code',
		client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
		redirect_uri: CALLBACK,
		code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
		code_challenge_method: 'S256',
		state: crypto.randomUUID(),
		...more,
	})}`;

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const numberOn = async (page: Page) => {
	const text = await page.getByText(/^\d{3}\s\d{3}$/).innerText();
	return text.replace(/\s/g, '');
};

type Phone = { headers: { Authorization: string } };

test.beforeEach(async ({ context }) => {
	// The agent's own small server, on the person's computer.
	await context.route(`${CALLBACK}*`, (route) =>
		route.fulfill({ contentType: 'text/html', body: '<h1>Back in the agent</h1>' }),
	);
});

async function phoneOf(request: Parameters<typeof ownerApi>[0]): Promise<Phone> {
	const owner = await ownerApi(request);
	const { code } = await owner.invite('Ana');
	const { token } = await owner.signIn(code);
	return { headers: { Authorization: `Bearer ${token}` } };
}

test('the page waits, and goes back to the agent once the person approves', async ({
	page,
	request,
}) => {
	const phone = await phoneOf(request);
	await page.goto(address({ state: 'abc' }));
	await expect(title(page)).toHaveText('Connect Claude Code to gymdrn');
	await expect(page.getByRole('status')).toHaveText(
		'Waiting for you to approve. Keep this page open.',
	);
	await expect(page.getByRole('listitem')).toHaveCount(3);
	const number = await numberOn(page);
	const looked = await request.post('/api/agents/requests', { ...phone, data: { number } });
	const { id, app } = (await looked.json()) as { id: string; app: string };
	expect(app).toBe('Claude Code');
	await request.post(`/api/agents/requests/${id}/approve`, phone);
	await expect(title(page)).toHaveText('Back in the agent', { timeout: 10_000 });
	const { searchParams } = new URL(page.url());
	expect(searchParams.get('state')).toBe('abc');
	expect(searchParams.get('code')).toMatch(/^[\w-]{43}$/);
	expect(searchParams.get('iss')).toBe(new URL(test.info().project.use.baseURL ?? '').origin);
});

test('a browser that has gymdrn installed shows the page too, with the same number after a reload', async ({
	page,
	request,
}) => {
	await phoneOf(request);
	await page.goto('/workout');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	await page.goto(address());
	const number = await numberOn(page);
	await page.reload();
	expect(await numberOn(page)).toBe(number);
});

test('cancelling goes back to the agent with a no', async ({ page, request }) => {
	await phoneOf(request);
	await page.goto(address());
	await page.getByRole('button', { name: 'Cancel' }).tap();
	await expect(title(page)).toHaveText('Back in the agent');
	expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied');
});

test('a late answer does not undo a cancel', async ({ page, request }) => {
	await phoneOf(request);
	const asked = Promise.withResolvers<void>();
	const late = Promise.withResolvers<void>();
	const seen: string[] = [];
	await page.route('**/api/oauth/authorize/status*', async (route) => {
		asked.resolve();
		await late.promise;
		await route.fulfill({ json: { state: 'done', location: `${CALLBACK}?code=dead` } });
	});
	await page.context().unroute(`${CALLBACK}*`);
	// The page stays, as when the agent is slow to take over.
	await page.context().route(`${CALLBACK}*`, (route) => {
		seen.push(new URL(route.request().url()).search);
		return route.fulfill({ status: 204 });
	});
	await page.goto(address());
	await asked.promise;
	await page.getByRole('button', { name: 'Cancel' }).tap();
	await expect.poll(() => seen.length).toBe(1);
	const answered = page.waitForResponse('**/api/oauth/authorize/status*');
	late.resolve();
	await answered;
	await page.waitForTimeout(500);
	expect(seen).toEqual([expect.stringContaining('error=access_denied')]);
});

test('a code that comes while cancelling is not used', async ({ page, request }) => {
	await phoneOf(request);
	const status = Promise.withResolvers<void>();
	const cancel = Promise.withResolvers<void>();
	const asked = Promise.withResolvers<void>();
	const seen: string[] = [];
	await page.route('**/api/oauth/authorize/status*', async (route) => {
		asked.resolve();
		await status.promise;
		await route.fulfill({ json: { state: 'done', location: `${CALLBACK}?code=late` } });
	});
	await page.route('**/api/oauth/authorize/cancel*', async (route) => {
		await cancel.promise;
		await route.fulfill({
			json: { state: 'done', location: `${CALLBACK}?error=access_denied` },
		});
	});
	await page.context().unroute(`${CALLBACK}*`);
	await page.context().route(`${CALLBACK}*`, (route) => {
		seen.push(new URL(route.request().url()).search);
		return route.fulfill({ status: 204 });
	});
	await page.goto(address());
	await asked.promise;
	const cancelling = page.waitForRequest('**/api/oauth/authorize/cancel*');
	await page.getByRole('button', { name: 'Cancel' }).tap();
	await cancelling;
	const answered = page.waitForResponse('**/api/oauth/authorize/status*');
	status.resolve();
	await answered;
	await page.waitForTimeout(500);
	cancel.resolve();
	await expect.poll(() => seen).toEqual(['?error=access_denied']);
});

test('cancelling that fails leaves the page asking', async ({ page, request }) => {
	await phoneOf(request);
	let failed = false;
	await page.route('**/api/oauth/authorize/cancel*', async (route) => {
		failed = true;
		await route.abort();
	});
	await page.route('**/api/oauth/authorize/status*', (route) =>
		route.fulfill({
			json: failed ? { state: 'done', location: `${CALLBACK}?code=x` } : { state: 'waiting' },
		}),
	);
	await page.goto(address());
	await page.getByRole('button', { name: 'Cancel' }).tap();
	await expect(title(page)).toHaveText('Back in the agent', { timeout: 8000 });
});

test('a request that never gets an answer does not stop the page', async ({ page, request }) => {
	await phoneOf(request);
	let asked = 0;
	await page.route('**/api/oauth/authorize/status*', async (route) => {
		asked++;
		if (asked > 1) await route.fulfill({ json: { state: 'expired' } });
	});
	await page.goto(address());
	await expect(page.getByText('This number ran out.')).toBeVisible({ timeout: 16_000 });
	expect(asked).toBe(2);
});

test('it asks at once when it is seen again, and a lost signal does not stop it', async ({
	page,
	request,
}) => {
	await phoneOf(request);
	let asked = 0;
	let lost = true;
	await page.route('**/api/oauth/authorize/status*', async (route) => {
		asked++;
		if (lost) await route.abort();
		else await route.fulfill({ json: { state: 'waiting' } });
	});
	await page.goto(address());
	await expect.poll(() => asked, { timeout: 8000 }).toBeGreaterThanOrEqual(2);
	lost = false;
	const see = (state: string) =>
		page.evaluate((value) => {
			Object.defineProperty(document, 'visibilityState', { value, configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
		}, state);
	await see('hidden');
	await page.waitForTimeout(500);
	const hidden = asked;
	await page.waitForTimeout(3500);
	expect(asked, 'not while nobody looks').toBe(hidden);
	await see('visible');
	await expect.poll(() => asked, { timeout: 1000 }).toBeGreaterThan(hidden);
	await expect(page.getByRole('status')).toContainText('Waiting for you');
});

test('a number that ran out can be replaced', async ({ page, request }) => {
	await phoneOf(request);
	await page.route('**/api/oauth/authorize/status*', (route) =>
		route.fulfill({ json: { state: 'expired' } }),
	);
	await page.goto(address());
	await expect(page.getByText('This number ran out.')).toBeVisible();
	await expect(page.getByText(/^\d{3}\s\d{3}$/)).toBeHidden();
	await expect(page.getByText('On your phone')).toBeHidden();
	await page.unroute('**/api/oauth/authorize/status*');
	await page.getByRole('button', { name: 'Get a new number' }).tap();
	await expect(page.getByText(/^\d{3}\s\d{3}$/)).toBeVisible();
});

test('if the agent does not take over, there is a way back', async ({ page, request }) => {
	await phoneOf(request);
	// An address the browser can't leave the page for, as when the agent was closed.
	await page.route('**/api/oauth/authorize/status*', (route) =>
		route.fulfill({ json: { state: 'done', location: `${CALLBACK}?code=x` } }),
	);
	await page.context().unroute(`${CALLBACK}*`);
	await page.context().route(`${CALLBACK}*`, (route) => route.fulfill({ status: 204 }));
	await page.goto(address());
	await expect(page.getByRole('status')).toHaveText('Done. You can go back to Claude Code.');
	await expect(page.getByRole('link', { name: 'Back to Claude Code' })).toHaveAttribute(
		'href',
		`${CALLBACK}?code=x`,
	);
	await expect(page.getByRole('button', { name: 'Cancel' })).toBeHidden();
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`${colorScheme}, ${locale}`, () => {
			test.use({ colorScheme, locale, viewport: { width: 320, height: 568 } });

			test('every state fits a small phone and is accessible', async ({ page, request }) => {
				await phoneOf(request);
				const check = async (state: string) => {
					await expect(title(page)).toBeVisible();
					expect((await scan(page)).violations, state).toEqual([]);
					expect(await tooWide(page), state).toBe('');
				};
				await page.goto(address());
				await expect(page.locator('html')).toHaveAttribute(
					'lang',
					new RegExp(`^${locale.slice(0, 2)}`),
				);
				await check('waiting');
				await page.route('**/api/oauth/authorize/status*', (route) =>
					route.fulfill({ json: { state: 'expired' } }),
				);
				await page.reload();
				await expect(page.getByText(/ran out|venceu/)).toBeVisible();
				await check('expired');
				await page.unroute('**/api/oauth/authorize/status*');
				await page.route('**/api/oauth/authorize/status*', (route) =>
					route.fulfill({ json: { state: 'done', location: `${CALLBACK}?code=x` } }),
				);
				await page.context().unroute(`${CALLBACK}*`);
				await page.context().route(`${CALLBACK}*`, (route) => route.fulfill({ status: 204 }));
				await page.goto(address());
				await expect(page.getByText(/^(Done|Pronto)\./)).toBeVisible();
				await check('done');
				// More than 10, because new 15 minutes may begin in between.
				let status = 200;
				for (let i = 0; i < 25 && status !== 429; i++) {
					status = (await page.request.get(address())).status();
				}
				await page.goto(address());
				await expect(title(page)).toHaveText(/^(Too many tries|Tentativas demais)/);
				await check('too many');
				await page.goto(address({ redirect_uri: 'https://evil.example/' }));
				await expect(title(page)).toHaveText(/^(This app can’t connect|Este app não pode)/);
				await check('unknown app');
			});
		});
	}
}

test('a computer shows it in one column', async ({ browser, baseURL, request }) => {
	await phoneOf(request);
	const context = await browser.newContext({ ...devices['Desktop Chrome'], baseURL });
	const page = await context.newPage();
	await page.goto(address());
	const card = await page.getByText('On your phone').locator('..').boundingBox();
	expect(card?.width).toBeLessThanOrEqual(448);
	await context.close();
});
