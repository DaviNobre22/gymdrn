import { devices, expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { startAgent } from './support/agent';
import { hiddenFocus, tooWide } from './support/layout';
import { newOwnerCode, ownerApi } from './support/server';

const LIST = '/settings/agents';
const CONNECT = '/settings/agents/connect';
const REQUESTS = '**/api/agents/requests';
const AGENTS = '**/api/agents';
const DAY = 24 * 60 * 60 * 1000;

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const field = (page: Page) => page.getByRole('textbox', { name: 'Number on the page' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const approval = (page: Page) => page.getByRole('dialog', { name: 'Claude Code wants to connect' });

async function signIn(page: Page, code: string) {
	await page.goto('/settings/account');
	await page.getByRole('textbox', { name: /Invite code|Código de convite/ }).fill(code);
	await page.getByRole('button', { name: /^(Sign in|Entrar)$/ }).tap();
	await expect(page.getByRole('button', { name: /^(Sign out|Sair da conta)$/ })).toBeVisible();
}

async function typeNumber(page: Page, number: string) {
	await field(page).fill(number);
	await button(page, 'Continue').tap();
}

/** A request the server knows nothing about, for what the screen does with each answer. */
const known = (page: Page) =>
	page.route(REQUESTS, (route) =>
		route.fulfill({
			json: { id: 'r1', app: 'Claude Code', expiresAt: Date.now() + 5 * 60_000 },
		}),
	);

test('an agent is connected by its number, asks, and is disconnected', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	await signIn(page, (await (await ownerApi(request)).invite('Ana')).code);
	await page.goto('/settings');
	await page.getByRole('link', { name: /AI agents/ }).tap();
	await expect(title(page)).toHaveText('AI agents');
	await expect(page.getByText(/Connect Claude or ChatGPT and ask/)).toBeVisible();
	await page.getByRole('link', { name: 'Connect an agent' }).tap();
	await expect(title(page)).toHaveText('Connect an agent');
	await expect(page.getByRole('main')).toContainText('a page you opened yourself just now');

	const agent = await startAgent(browser, request, baseURL);
	await field(page).pressSequentially(agent.number);
	await expect(field(page), 'as the page shows it').toHaveValue(/^\d{3} \d{3}$/);
	await button(page, 'Continue').tap();
	await expect(approval(page).getByRole('listitem')).toHaveText([
		/See your routines/,
		/See your past workouts and records/,
		/Create and change your routines, without asking first/,
		/It can’t delete routines or change your workouts/,
	]);
	await expect(approval(page)).toContainText('goes to Claude Code, made by Anthropic');
	await button(page, 'Approve').tap();

	await expect(title(page)).toHaveText('AI agents');
	await expect(page.getByRole('status')).toHaveText(
		'Approved. Waiting for Claude Code to finish in the browser.',
	);
	await agent.finish();
	// Without leaving the screen.
	await expect(page.getByRole('status')).toHaveText('Claude Code is connected.');
	const row = page.getByRole('main').getByRole('listitem');
	await expect(row).toHaveCount(1);
	await expect(row).toContainText('Connected today · Not used yet');
	await expect(row, 'the person was told it can change routines').not.toContainText(
		'Can only read',
	);

	expect(await agent.ask()).toBe(200);
	await page.reload();
	await expect(row).toContainText('Connected today · Last used today');
	await expect(page.getByText('Claude Code is connected.')).toBeHidden();

	await row.getByRole('button').tap();
	const sheet = page.getByRole('dialog', { name: 'Disconnect Claude Code?' });
	await sheet.getByRole('button', { name: 'Cancel' }).tap();
	await expect(sheet).toBeHidden();
	expect(await agent.ask()).toBe(200);
	await row.getByRole('button').tap();
	await sheet.getByRole('button', { name: 'Disconnect' }).tap();
	await expect(row).toHaveCount(0);
	await expect(page.getByText(/Connect Claude or ChatGPT and ask/)).toBeVisible();
	await expect(page.getByRole('link', { name: 'Connect an agent' })).toBeFocused();
	expect(await agent.ask()).toBe(401);
	await agent.close();
});

test('saying no tells the agent, and only closing the sheet does not', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	await signIn(page, await newOwnerCode());
	const agent = await startAgent(browser, request, baseURL);
	await page.goto(CONNECT);
	await typeNumber(page, agent.number);
	await expect(approval(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(approval(page)).toBeHidden();
	await expect(field(page)).toHaveValue(/^\d{3} \d{3}$/);
	await button(page, 'Continue').tap();
	await button(page, 'Don’t connect').tap();
	expect((await agent.answer()).get('error')).toBe('access_denied');
	await expect(title(page)).toHaveText('AI agents');
	await expect(page.getByRole('status')).toHaveText('');
	await agent.close();
});

test('a number that doesn’t work says why, and stays to be corrected', async ({ page }) => {
	await signIn(page, await newOwnerCode());
	await page.goto(CONNECT);
	let asked = 0;
	page.on('request', (request) => {
		if (request.url().endsWith('/api/agents/requests')) asked++;
	});
	const alert = page.getByRole('alert');
	await typeNumber(page, '482 91');
	await expect(alert).toHaveText('Type the 6 digits on the page.');
	await expect(field(page)).toBeFocused();
	expect(asked).toBe(0);

	// No page shows this one. If one ever does, once in a million, this fails and the next run passes.
	await typeNumber(page, '482 915');
	await expect(alert).toHaveText(/^That number didn’t work/);
	await expect(field(page)).toHaveValue('482 915');
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
	await field(page).press('Backspace');
	await expect(alert).toBeHidden();

	for (const [answer, text] of [
		[{ status: 429, json: { error: 'too-many' } }, /^Too many tries\. Wait 15 minutes/],
		[{ status: 500, body: '' }, /^Something went wrong/],
		[null, /^No signal/],
	] as const) {
		await page.unroute(REQUESTS);
		await page.route(REQUESTS, (route) => (answer ? route.fulfill(answer) : route.abort()));
		await typeNumber(page, '482 915');
		await expect(alert).toHaveText(text);
		await expect(field(page)).toHaveValue('482 915');
	}
});

test('disconnecting an agent that just arrived takes its message away', async ({ page }) => {
	await signIn(page, await newOwnerCode());
	await page.goto(CONNECT);
	await known(page);
	const at = Date.now() + 60_000;
	await page.route(AGENTS, (route) =>
		route.fulfill({
			json: [{ id: 'a1', name: 'Claude Code', createdAt: at, lastSeenAt: at, requestId: 'r1' }],
		}),
	);
	await page.route('**/api/agents/a1', (route) => route.fulfill({ status: 204 }));
	await page.route('**/api/agents/requests/r1/approve', (route) => route.fulfill({ status: 204 }));
	await typeNumber(page, '482915');
	await button(page, 'Approve').tap();
	await expect(page.getByRole('status')).toHaveText('Claude Code is connected.');
	await page.getByRole('main').getByRole('listitem').getByRole('button').tap();
	await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).tap();
	await expect(page.getByText(/Connect Claude or ChatGPT and ask/)).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('');
});

test('approving can be tried again after a lost signal, and a number can run out', async ({
	page,
}) => {
	await signIn(page, await newOwnerCode());
	await page.goto(CONNECT);
	await known(page);
	await page.route('**/api/agents/requests/r1/approve', (route) => route.abort());
	await typeNumber(page, '482915');
	await button(page, 'Approve').tap();
	await expect(approval(page).getByRole('alert')).toHaveText(/^No signal/);
	await expect(button(page, 'Approve')).toBeEnabled();

	await page.unroute('**/api/agents/requests/r1/approve');
	await page.route('**/api/agents/requests/r1/approve', (route) =>
		route.fulfill({ status: 404, json: { error: 'missing' } }),
	);
	await button(page, 'Approve').tap();
	await expect(approval(page)).toBeHidden();
	await expect(page.getByRole('main').getByRole('alert')).toHaveText(/^That number ran out/);
	await expect(field(page)).toBeFocused();
});

test('saying no after an approval whose answer was lost keeps the agent out', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	await signIn(page, await newOwnerCode());
	const agent = await startAgent(browser, request, baseURL);
	await page.goto(CONNECT);
	await typeNumber(page, agent.number);
	await page.route('**/api/agents/requests/*/approve', async (route) => {
		await route.fetch();
		await route.abort();
	});
	await button(page, 'Approve').tap();
	await expect(approval(page).getByRole('alert')).toHaveText(/^No signal/);
	await agent.answer();
	await button(page, 'Don’t connect').tap();
	await expect(title(page)).toHaveText('AI agents');
	await agent.finish();
	expect(await agent.ask()).toBe(401);
	await agent.close();
});

test('an agent that never finishes is not shown as connected', async ({ page }) => {
	await signIn(page, await newOwnerCode());
	await page.clock.install();
	await page.goto(CONNECT);
	await known(page);
	let asked = 0;
	await page.route(AGENTS, (route) => {
		asked++;
		// The same app on another computer, connected just now.
		const at = Date.now();
		return route.fulfill({
			json: [{ id: 'a1', name: 'Claude Code', createdAt: at, lastSeenAt: at, requestId: 'r0' }],
		});
	});
	await page.route('**/api/agents/requests/r1/approve', (route) => route.fulfill({ status: 204 }));
	await typeNumber(page, '482915');
	await button(page, 'Approve').tap();
	await expect(page.getByRole('status')).toHaveText(/^Approved\. Waiting/);
	await expect.poll(() => asked).toBeGreaterThan(0);
	await page.clock.runFor(130_000);
	await expect(page.getByRole('status')).toHaveText(/^Claude Code hasn’t finished/);
	const stopped = asked;
	expect(stopped, 'not more often than every 2 seconds').toBeLessThanOrEqual(66);
	await page.clock.runFor(60_000);
	expect(asked, 'it stops asking').toBe(stopped);
	// Coming back to the app looks once more.
	await page.unroute(AGENTS);
	await page.route(AGENTS, (route) =>
		route.fulfill({
			json: [
				{
					id: 'a2',
					name: 'Claude Code',
					createdAt: Date.now(),
					lastSeenAt: Date.now(),
					requestId: 'r1',
				},
			],
		}),
	);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(page.getByRole('status')).toHaveText('Claude Code is connected.');
});

test('without an account both screens say to turn on backup first, and ask nothing', async ({
	page,
}) => {
	const asked: string[] = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.startsWith('/api/')) asked.push(request.url());
	});
	for (const path of [CONNECT, LIST]) {
		await page.goto(path);
		await expect(page.getByText(/turn on backup and sync first/)).toBeVisible();
		await expect(field(page)).toBeHidden();
	}
	await page.getByRole('link', { name: 'Backup and sync' }).tap();
	await expect(title(page)).toHaveText('Backup and sync');
	expect(asked).toEqual([]);
});

test('a list or a disconnect that fails says so and can be tried again', async ({ page }) => {
	await signIn(page, await newOwnerCode());
	await page.route(AGENTS, (route) => route.abort());
	await page.goto(LIST);
	await expect(page.getByRole('alert')).toHaveText(/^No signal/);
	await page.unroute(AGENTS);
	await page.route(AGENTS, (route) => route.fulfill({ status: 500, body: '' }));
	await button(page, 'Try again').tap();
	await expect(page.getByRole('alert')).toHaveText('Couldn’t load your agents.');
	await page.unroute(AGENTS);
	const at = Date.now() - DAY;
	await page.route(AGENTS, (route) =>
		route.fulfill({ json: [{ id: 'a1', name: 'ChatGPT', createdAt: at, lastSeenAt: at }] }),
	);
	await button(page, 'Try again').tap();
	const row = page.getByRole('main').getByRole('listitem');
	await expect(row).toContainText('Connected yesterday · Not used yet');

	await page.route('**/api/agents/a1', (route) => route.abort());
	await row.getByRole('button').tap();
	const sheet = page.getByRole('dialog', { name: 'Disconnect ChatGPT?' });
	await sheet.getByRole('button', { name: 'Disconnect' }).tap();
	await expect(sheet.getByRole('alert')).toHaveText(/^No signal/);
	await expect(row).toHaveCount(1);
});

test('the address for the agent is copied with one tap', async ({ page, context, baseURL }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await signIn(page, await newOwnerCode());
	await page.goto(CONNECT);
	const address = `${new URL(baseURL ?? '').origin}/mcp`;
	await expect(page.getByText(address)).toBeVisible();
	await button(page, 'Copy').tap();
	await expect(button(page, 'Copied')).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
});

test('the owner sees the agents of everybody, and ends them alone or with a lost phone', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	const owner = await ownerApi(request);
	const name = `Bia ${Date.now()}`;
	const { code } = await owner.invite(name);
	const context = await browser.newContext({ ...devices['Pixel 7'], baseURL });
	const friend = await context.newPage();
	await signIn(friend, code);
	const connect = async () => {
		const agent = await startAgent(browser, request, baseURL);
		await friend.goto(CONNECT);
		await typeNumber(friend, agent.number);
		await button(friend, 'Approve').tap();
		await agent.finish();
		return agent;
	};
	const first = await connect();
	const second = await connect();

	await signIn(page, await newOwnerCode());
	await page.goto('/settings/people');
	const person = page.getByTestId('person').filter({ has: page.getByRole('heading', { name }) });
	const ends = person.getByRole('button', { name: 'Disconnect Claude Code' });
	await expect(ends).toHaveCount(2);
	// From the lost phone, after the owner opened this screen.
	const third = await connect();
	await expect(person).toContainText('AI agent, not used yet');
	await ends.last().tap();
	await page
		.getByRole('dialog', { name: 'Disconnect Claude Code?' })
		.getByRole('button', { name: 'Disconnect' })
		.tap();
	await expect(ends).toHaveCount(1);
	const working = async () => [await first.ask(), await second.ask()].sort();
	expect(await working()).toEqual([200, 401]);

	// The phone ends, the agent can't be ended, and trying again finishes it.
	await page.route('**/api/agents/*', (route) => route.abort());
	await person.getByRole('button', { name: /^End session/ }).tap();
	const sheet = page.getByRole('dialog', { name: /End this session/ });
	const also = sheet.getByRole('checkbox', { name: 'Also disconnect their AI agent' });
	await expect(also).not.toBeChecked();
	await also.check();
	await sheet.getByRole('button', { name: 'End session' }).tap();
	await expect(sheet.getByRole('alert')).toHaveText(/^No signal/);
	await page.unroute('**/api/agents/*');
	await sheet.getByRole('button', { name: 'End session' }).tap();
	await expect(sheet).toBeHidden();
	await expect(person).toContainText('No phones');
	await expect(ends).toHaveCount(0);
	expect(await working()).toEqual([401, 401]);
	expect(await third.ask(), 'the one this screen had never shown').toBe(401);

	await Promise.all([first.close(), second.close(), third.close(), context.close()]);
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`${colorScheme}, ${locale}`, () => {
			test.use({ colorScheme, locale, viewport: { width: 320, height: 568 } });

			test('every state fits a small phone and is accessible', async ({ page }) => {
				const check = async (state: string) => {
					expect((await scan(page)).violations, state).toEqual([]);
					expect(await tooWide(page), state).toBe('');
				};
				await page.goto(LIST);
				await expect(page.getByRole('link', { name: /^Backup (and|e) / })).toBeVisible();
				await check('signed out');
				await signIn(page, await newOwnerCode());
				await page.goto('/settings');
				await expect(page.getByRole('link', { name: /AI agents|Agentes de IA/ })).toBeVisible();
				await check('settings');

				await page.route(AGENTS, (route) => route.fulfill({ json: [] }));
				await page.goto(LIST);
				await expect(page.getByText(/Claude (or|ou o) ChatGPT/)).toBeVisible();
				await check('empty');
				await page.unroute(AGENTS);
				await page.route(AGENTS, (route) => route.abort());
				await page.reload();
				await expect(page.getByRole('alert')).toBeVisible();
				await check('offline');
				await page.unroute(AGENTS);
				const now = Date.now();
				await page.route(AGENTS, (route) =>
					route.fulfill({
						json: [
							{
								id: 'a',
								name: 'Claude Code',
								createdAt: now - 80 * DAY,
								lastSeenAt: now - 40 * DAY,
								canWrite: false,
							},
							{ id: 'b', name: 'ChatGPT', createdAt: now, lastSeenAt: now, canWrite: true },
						],
					}),
				);
				await page.reload();
				const rows = page.getByRole('main').getByRole('listitem');
				await expect(rows).toHaveCount(2);
				await expect(rows.last()).toContainText(/Can only read|Só pode ver/);
				await expect(rows.first()).not.toContainText(/Can only read|Só pode ver/);
				await check('list');
				await rows.last().getByRole('button').tap();
				await expect(page.getByRole('dialog')).toBeVisible();
				await check('disconnect');

				await page.goto(CONNECT);
				const number = page.getByRole('textbox');
				await number.fill('12');
				await number.press('Enter');
				await expect(page.getByRole('alert')).toBeVisible();
				expect(await hiddenFocus(page)).toBe('');
				await check('wrong number');
				await known(page);
				await number.fill('482915');
				await number.press('Enter');
				await expect(page.getByRole('dialog')).toBeVisible();
				await check('approve');
				await page.route('**/api/agents/requests/r1/approve', (route) =>
					route.fulfill({ status: 204 }),
				);
				await page.getByRole('button', { name: /^(Approve|Aprovar)$/ }).tap();
				await expect(page.getByRole('status')).toContainText('Claude Code');
				await check('waiting');
			});
		});
	}
}
