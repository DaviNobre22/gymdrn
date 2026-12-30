import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import type { RestAlertTime } from '../src/lib/sync/protocol';
import { scan } from './support/accessibility';
import { newOwnerCode } from './support/server';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/made-up';

const choice = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
/** The radio itself is hidden: people press its text. */
const choose = (page: Page, name: string) => page.getByText(name, { exact: true }).tap();
const dock = (page: Page) => page.getByRole('region', { name: 'Now', exact: true });

/** Chrome's own push service is outside this computer, so only the subscription is made up. */
async function madeUpPushService(page: Page) {
	await page.addInitScript((endpoint) => {
		PushManager.prototype.subscribe = async () => ({ endpoint }) as PushSubscription;
	}, ENDPOINT);
}

async function signIn(page: Page) {
	await page.goto('/settings/account');
	await page.getByRole('textbox', { name: 'Invite code' }).fill(await newOwnerCode());
	await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

/** Signed in, with the alert on. Keeps the rest times the server would get, instead of sending them. */
async function turnedOn(page: Page, context: BrowserContext) {
	const times: RestAlertTime[] = [];
	await context.grantPermissions(['notifications']);
	await madeUpPushService(page);
	await page.route('**/api/rest-alert', async (route) => {
		times.push(route.request().postDataJSON());
		await route.fulfill({ status: 204 });
	});
	await signIn(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.goto('/settings');
	const registered = page.waitForRequest('**/api/rest-alert/phone');
	await choose(page, 'On');
	expect((await registered).postDataJSON()).toEqual({ endpoint: ENDPOINT });
	await expect(choice(page, 'On')).toBeChecked();
	await expect(page.getByText('Turning on…')).toBeHidden();
	return times;
}

/** Marks the first of 3 sets as done. */
async function rest(page: Page) {
	await page.goto('/');
	await page.getByRole('button', { name: 'Start workout' }).tap();
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Pullups');
	await page.getByRole('main').getByRole('listitem').getByText('Pullups', { exact: true }).tap();
	const pullups = page.getByRole('region', { name: 'Pullups', exact: true });
	for (const number of [2, 3]) {
		await pullups.getByRole('button', { name: 'Add set' }).tap();
		await expect(pullups.getByRole('group', { name: `Set ${number}`, exact: true })).toBeVisible();
	}
	const first = pullups.getByRole('group', { name: 'Set 1', exact: true });
	await first.getByRole('textbox', { name: 'Reps', exact: true }).fill('12');
	await first.getByRole('button', { name: 'Done', exact: true }).tap();
	await expect(dock(page).getByRole('timer')).toBeVisible();
}

async function visibility(page: Page, state: 'hidden' | 'visible') {
	await page.evaluate((next) => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
		document.dispatchEvent(new Event('visibilitychange'));
	}, state);
}

function about(time: RestAlertTime | undefined, seconds: number) {
	expect(time?.inMs).toBeLessThanOrEqual(seconds * 1000);
	expect(time?.inMs).toBeGreaterThan((seconds - 6) * 1000);
}

test('the server learns when the rest ends, and of every change to it', async ({
	page,
	context,
}) => {
	const times = await turnedOn(page, context);
	await rest(page);
	await expect.poll(() => times.length).toBe(1);
	about(times[0], 120);

	// Past the time the Dock ignores a second tap.
	await page.waitForTimeout(450);
	await dock(page).getByRole('button', { name: '15 seconds more' }).tap();
	await dock(page).getByRole('button', { name: '15 seconds more' }).tap();
	await expect.poll(() => times.length).toBe(2);
	about(times[1], 150);

	await dock(page).getByRole('button', { name: 'Skip' }).tap();
	await expect.poll(() => times.length).toBe(3);
	expect(times[2]?.inMs).toBeNull();
	const orders = times.map(({ order }) => order);
	expect(orders).toEqual(orders.toSorted((a, b) => a - b));
	expect(new Set(orders).size).toBe(3);
});

test('with the app open near the end no push comes, and locking the phone then brings it back', async ({
	page,
	context,
}) => {
	const times = await turnedOn(page, context);
	await page.clock.install();
	await rest(page);
	await page.clock.runFor(1000);
	await expect.poll(() => times.length).toBe(1);
	const left = times[0]?.inMs ?? 0;

	await page.clock.runFor(left - 5000);
	expect(times).toHaveLength(1);
	await page.clock.runFor(2500);
	await expect.poll(() => times.length).toBe(2);
	expect(times[1]?.inMs).toBeNull();

	await visibility(page, 'hidden');
	await expect.poll(() => times.length).toBe(3);
	expect(times[2]?.inMs).toBeGreaterThan(0);
	expect(times[2]?.inMs).toBeLessThanOrEqual(3000);
});

test('the push shows the next set in the language of the app, and opening the app clears it', async ({
	page,
	context,
}) => {
	const times = await turnedOn(page, context);
	const cdp = await context.newCDPSession(page);
	const registrations: { registrationId: string }[] = [];
	cdp.on('ServiceWorker.workerRegistrationUpdated', (event) =>
		registrations.push(...event.registrations),
	);
	await cdp.send('ServiceWorker.enable');
	await rest(page);
	await expect.poll(() => times.length).toBe(1);

	const shown = () =>
		page.evaluate(async () => {
			const registration = await navigator.serviceWorker.ready;
			return (await registration.getNotifications()).map(({ title, body }) => ({ title, body }));
		});
	const push = () =>
		cdp.send('ServiceWorker.deliverPushMessage', {
			origin: new URL(page.url()).origin,
			registrationId: registrations[0]?.registrationId ?? '',
			data: '',
		});

	await push();
	await expect.poll(shown).toEqual([{ title: 'Rest over', body: 'Pullups · Set 2 of 3' }]);
	await visibility(page, 'visible');
	await expect.poll(shown).toEqual([]);

	await page.evaluate(() => localStorage.setItem('language', 'pt'));
	await page.reload();
	await expect(page.getByRole('timer')).toBeVisible();
	await expect
		.poll(() => page.evaluate(async () => (await caches.match('/rest-notice'))?.json()))
		.toMatchObject({ title: 'Fim do descanso' });
	await push();
	await expect
		.poll(shown)
		.toEqual([{ title: 'Fim do descanso', body: expect.stringMatching(/2/) }]);
});

test('turning it off forgets the phone, and nothing more is sent', async ({ page, context }) => {
	const times = await turnedOn(page, context);
	const forgotten = page.waitForRequest(
		(request) => request.method() === 'DELETE' && request.url().endsWith('/api/rest-alert/phone'),
	);
	await choose(page, 'Off');
	await forgotten;
	await expect(choice(page, 'Off')).toBeChecked();
	await rest(page);
	await page.waitForTimeout(1000);
	expect(times).toEqual([]);
});

test('it says why it could not be turned on, and goes back to off', async ({ page, context }) => {
	const says = async (text: string) => {
		await choose(page, 'On');
		await expect(page.getByRole('alert')).toHaveText(text);
		await expect(choice(page, 'Off')).toBeChecked();
	};
	await page.goto('/settings');
	await says('Sign in first, under Backup and sync.');
	expect((await scan(page)).violations).toEqual([]);

	await signIn(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.goto('/settings');
	// Chrome in tests answers the question with a no.
	await says('Notifications are blocked. Allow them for gymdrn in the phone’s settings.');

	await context.grantPermissions(['notifications']);
	await page.route('**/api/rest-alert/key', (route) => route.abort());
	await says('Couldn’t turn it on. Check the signal and try again.');

	await page.unroute('**/api/rest-alert/key');
	await page.evaluate(() => {
		PushManager.prototype.subscribe = () => new Promise(() => {});
	});
	await page.clock.install();
	await choose(page, 'On');
	await expect(page.getByText('Turning on…')).toBeVisible();
	await page.clock.runFor(1000);
	await expect(async () => {
		await page.clock.runFor(15_000);
		await expect(page.getByRole('alert')).toHaveText(/^Couldn’t turn it on/, { timeout: 500 });
	}).toPass();
	await expect(choice(page, 'Off')).toBeChecked();

	await page.evaluate(() => Reflect.deleteProperty(window, 'PushManager'));
	await says('Add gymdrn to the Home Screen and turn this on there.');
});
