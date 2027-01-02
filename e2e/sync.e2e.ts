import {
	type APIRequestContext,
	type Browser,
	type BrowserContext,
	devices,
	expect,
	type Page,
	test,
} from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase, seedFiveYears } from './support/database';
import { timeToMark } from './support/mark';
import { newOwnerCode, ownerApi } from './support/server';

const DONE_MS = 100;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

const title = (page: Page) => page.getByRole('heading', { level: 1 });

/** Saves a finished workout with 2 sets, through the same code the app uses. */
async function addWorkout(page: Page, name: string) {
	await addDatabase(page);
	await page.evaluate(async (workoutName) => {
		const { newId, openDatabase } = gymdrnDatabase;
		const db = await openDatabase();
		const id = newId();
		const finishedAt = Date.now() - 60_000;
		await db.save({
			workouts: [
				{
					id,
					name: workoutName,
					startedAt: finishedAt - 3_600_000,
					finishedAt,
					exerciseIds: ['Barbell_Squat'],
				},
			],
			sets: [0, 1].map((order) => ({
				id: newId(),
				workoutId: id,
				exerciseId: 'Barbell_Squat',
				order,
				kind: 'weight' as const,
				weight: 80,
				reps: 5,
				seconds: null,
				doneAt: finishedAt - 60_000,
			})),
		});
		db.close();
	}, name);
}

async function signIn(page: Page, code: string) {
	await page.goto('/settings/account');
	await page.getByRole('textbox', { name: 'Invite code' }).fill(code);
	await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

const status = (page: Page) => page.getByTestId('sync-status');

test('a new phone gets what was logged on the old one, also before it had an account', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	await page.goto('/workout');
	await addWorkout(page, 'Before the account');

	await page.goto('/settings');
	await page.getByRole('link', { name: /Backup and sync/ }).tap();
	await expect(title(page)).toHaveText('Backup and sync');
	// The way it was sent, in a message.
	await page
		.getByRole('textbox', { name: 'Invite code' })
		.fill(` ${code.toLowerCase().replaceAll('-', ' ')} `);
	await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(page.getByText('Ana', { exact: true })).toBeVisible();
	await expect(status(page)).toContainText('Everything is backed up');
	await page.goto('/settings');
	await expect(page.getByRole('link', { name: /Backup and sync/ })).toContainText('Backed up');

	const context = await browser.newContext({ ...devices['Pixel 7'], baseURL });
	const second = await context.newPage();
	await signIn(second, await owner.newCode(id));
	await expect(status(second)).toContainText('Everything is backed up');
	await second.getByRole('link', { name: 'Workout', exact: true }).tap();
	await second.getByRole('link', { name: 'History' }).tap();
	await second.getByRole('link', { name: /Before the account/ }).tap();
	await expect(second.getByRole('main')).toContainText('80');
	await context.close();
});

test('a wrong code says so, and the right one still works', async ({ page, request }) => {
	const owner = await ownerApi(request);
	const { code } = await owner.invite('Ana');
	await page.goto('/settings/account');
	const field = page.getByRole('textbox', { name: 'Invite code' });
	await field.fill('0000-0000-0000-0000');
	await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(page.getByRole('alert')).toContainText('code');
	await expect(field).toHaveValue('0000-0000-0000-0000');
	await expect(field).toHaveAttribute('aria-invalid', 'true');
	await field.fill(code);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(page.getByText('Ana', { exact: true })).toBeVisible();
});

test('signing in with no signal says so and keeps the code', async ({ page, context }) => {
	await page.goto('/settings/account');
	await expect(title(page)).toHaveText('Backup and sync');
	await context.setOffline(true);
	const field = page.getByRole('textbox', { name: 'Invite code' });
	await field.fill('ABCD-EFGH-JKMN-PQRS');
	await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(page.getByRole('alert')).toContainText('signal');
	await expect(field).toHaveValue('ABCD-EFGH-JKMN-PQRS');
	await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
});

test('a workout finished with no signal is backed up by itself when the signal is back', async ({
	page,
	context,
	request,
}) => {
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	await signIn(page, code);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.goto('/workout');
	await context.setOffline(true);
	await page.reload();
	await page.getByRole('button', { name: 'Start workout' }).tap();
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Pullups');
	await page.getByRole('main').getByRole('listitem').getByText('Pullups', { exact: true }).tap();
	await page.getByRole('textbox', { name: 'Reps', exact: true }).first().fill('8');
	await page.getByRole('button', { name: 'Done', exact: true }).first().tap();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await page
		.getByRole('dialog', { name: 'Finish workout?' })
		.getByRole('button', { name: 'Finish workout' })
		.tap();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await page.getByRole('link', { name: 'Today' }).tap();
	await page.getByRole('link', { name: 'Settings' }).tap();
	await page.getByRole('link', { name: /Backup and sync/ }).tap();
	await expect(status(page)).toContainText('No signal');
	await expect(status(page)).toContainText('1 change');
	await page.getByRole('link', { name: 'Workout', exact: true }).tap();
	await context.setOffline(false);
	// Nobody opens a screen or taps anything. Each look signs in once more, so not too often.
	await expect
		.poll(async () => (await owner.saved(id)).length, { intervals: [3000, 5000], timeout: 30_000 })
		.toBe(1);
});

test('the app never talks to the server without an account', async ({ page }) => {
	const requests: string[] = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.startsWith('/api')) requests.push(request.url());
	});
	await page.goto('/workout');
	await addWorkout(page, 'Mine');
	for (const address of [
		'/',
		'/workout',
		'/history',
		'/exercises',
		'/settings',
		'/settings/account',
	]) {
		await page.goto(address);
		await expect(title(page)).toBeVisible();
		await page.waitForTimeout(500);
	}
	expect(requests).toEqual([]);
});

test('asks the phone to keep the data, with or without an account', async ({ page }) => {
	await page.addInitScript(() => {
		const calls: number[] = [];
		Object.assign(window, { persistCalls: calls });
		navigator.storage.persisted = async () => false;
		navigator.storage.persist = async () => {
			calls.push(1);
			return true;
		};
	});
	await page.goto('/workout');
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { persistCalls: number[] }).persistCalls))
		.toHaveLength(1);
});

test('the history says that workouts are on their way instead of that there are none', async ({
	page,
	request,
}) => {
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	await page.goto('/workout');
	await addWorkout(page, 'From the old phone');
	await signIn(page, code);
	await expect(status(page)).toContainText('Everything is backed up');

	const context = await page
		.context()
		.browser()
		?.newContext({ ...devices['Pixel 7'] });
	if (!context) throw new Error('No browser');
	const second = await context.newPage();
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await context.route('**/api/sync', async (route) => {
		await held;
		await route.continue();
	});
	await second.goto(new URL('/workout', page.url()).href);
	await second.goto(new URL('/settings/account', page.url()).href);
	await second.getByRole('textbox', { name: 'Invite code' }).fill(await owner.newCode(id));
	await second.getByRole('button', { name: 'Sign in', exact: true }).tap();
	await expect(second.getByText('Ana', { exact: true })).toBeVisible();
	await second.getByRole('link', { name: 'Workout', exact: true }).tap();
	await second.getByRole('link', { name: 'History' }).tap();
	await expect(second.getByText('Getting your workouts')).toBeVisible();
	await expect(second.getByText('Finished workouts will show up here.')).toHaveCount(0);
	release();
	// Without leaving the screen.
	await expect(second.getByRole('link', { name: /From the old phone/ })).toBeVisible();
	await context.close();
});

test('the owner invites a friend, and can end the session of their phone', async ({
	page,
	browser,
	baseURL,
}) => {
	await signIn(page, await newOwnerCode());
	await page.getByRole('link', { name: 'People and phones' }).tap();
	await expect(title(page)).toHaveText('People and phones');
	const name = `Bia ${Date.now()}`;
	await page.getByRole('button', { name: 'Invite someone' }).tap();
	const sheet = page.getByRole('dialog', { name: 'Invite someone' });
	await sheet.getByRole('textbox', { name: 'Name' }).fill(name);
	await sheet.getByRole('button', { name: 'Make code' }).tap();
	const made = page.getByRole('dialog', { name: new RegExp(name) });
	const code = (await made.getByTestId('code').textContent())?.trim() ?? '';
	expect(code).toMatch(/^(\w{4}-){3}\w{4}$/);
	await expect(made.getByRole('button', { name: /Copy|Share/ }).first()).toBeVisible();
	await made.getByRole('button', { name: 'Close' }).tap();

	const context = await browser.newContext({ ...devices['Pixel 7'], baseURL });
	const friend = await context.newPage();
	await signIn(friend, code);
	await page.reload();
	const person = page.getByTestId('person').filter({ has: page.getByRole('heading', { name }) });
	await person.getByRole('button', { name: /^End session/ }).tap();
	const confirm = page.getByRole('dialog', { name: /End this session/ });
	await confirm.getByRole('button', { name: 'End session' }).tap();
	await expect(person.getByRole('button', { name: /^End session/ })).toHaveCount(0);
	await expect(person).toContainText('No phones');

	await friend.reload();
	await expect(friend.getByText(/signed out/)).toBeVisible();
	await expect(friend.getByRole('textbox', { name: 'Invite code' })).toBeVisible();
	await context.close();
});

test('people and phones says when it can’t be reached, and tries again', async ({
	page,
	context,
}) => {
	await signIn(page, await newOwnerCode());
	await context.route('**/api/people', (route) => route.abort());
	await page.getByRole('link', { name: 'People and phones' }).tap();
	await expect(page.getByRole('alert')).toBeVisible();
	await context.unroute('**/api/people');
	await page.getByRole('button', { name: 'Try again' }).tap();
	await expect(page.getByTestId('person').first()).toBeVisible();
});

test('signing out asks first, and keeps the workouts', async ({ page, request }) => {
	const owner = await ownerApi(request);
	await page.goto('/workout');
	await addWorkout(page, 'Still here');
	await signIn(page, (await owner.invite('Ana')).code);
	await page.getByRole('button', { name: 'Sign out' }).tap();
	const sheet = page.getByRole('dialog', { name: 'Sign out of this phone?' });
	await sheet.getByRole('button', { name: 'Sign out' }).tap();
	await expect(page.getByRole('textbox', { name: 'Invite code' })).toBeVisible();
	await page.goto('/history');
	await expect(page.getByRole('link', { name: /Still here/ })).toBeVisible();
});

/** Two phones of one person, both signed in. The first one already has these routines. */
async function twoPhones(
	page: Page,
	browser: Browser,
	request: APIRequestContext,
	baseURL: string | undefined,
	names: string[],
) {
	await page.goto('/settings');
	await addDatabase(page);
	await page.evaluate(async (all) => {
		const db = await gymdrnDatabase.openDatabase();
		await db.save({
			routines: all.map((name, order) => ({
				id: gymdrnDatabase.newId(),
				name,
				order,
				exercises: ['Barbell_Squat', 'Pullups'].map((exerciseId, index) => ({
					exerciseId,
					sets: [{ kind: index ? 'reps' : 'weight', weight: null, reps: 8, seconds: null }],
				})),
			})),
		});
		db.close();
	}, names);
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	await signIn(page, code);
	await expect(status(page)).toContainText('Everything is backed up');
	const context = await browser.newContext({ ...devices['Pixel 7'], baseURL });
	const second = await context.newPage();
	await signIn(second, await owner.newCode(id));
	await expect(status(second)).toContainText('Everything is backed up');
	const backedUp = async (one: Page) => {
		await one.goto('/settings/account');
		await expect(status(one)).toContainText('Everything is backed up');
	};
	return { second, context, backedUp };
}

/** As when the app is opened again, without leaving the screen. */
const comeBack = (page: Page) =>
	page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('a routine made and edited on one phone shows up on the other, and starts there', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	const { second, context, backedUp } = await twoPhones(page, browser, request, baseURL, [
		'Push A',
		'Pull A',
	]);
	await second.goto('/workout');
	await expect(second.getByRole('button', { name: 'Start Push A' })).toBeVisible();

	await page.goto('/workout');
	await page.getByRole('link', { name: 'Push A' }).tap();
	await page
		.getByRole('region', { name: 'Barbell Squat' })
		.getByRole('button', { name: 'Add set' })
		.tap();
	await page.getByRole('button', { name: 'Routine options' }).tap();
	await page.getByRole('textbox', { name: 'Name' }).fill('Push B');
	await page.getByRole('button', { name: 'Save', exact: true }).tap();
	await expect(title(page)).toHaveText('Push B');
	await backedUp(page);

	// The start screen was open all the time.
	await comeBack(second);
	await expect(second.getByRole('button', { name: 'Start Push B' })).toBeVisible();
	await expect(second.getByRole('main')).toContainText('3 sets');
	await second.getByRole('button', { name: 'Start Push B' }).tap();
	const squats = second.getByRole('region', { name: 'Barbell Squat', exact: true });
	await expect(squats.getByRole('group', { name: /^Set \d+$/ })).toHaveCount(2);
	await context.close();
});

test('a routine deleted on one phone while open on the other says so and stays deleted', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	const { second, context, backedUp } = await twoPhones(page, browser, request, baseURL, [
		'Push A',
	]);
	await second.goto('/workout');
	await second.getByRole('link', { name: 'Push A' }).tap();
	await expect(title(second)).toHaveText('Push A');

	await page.goto('/workout');
	await page.getByRole('link', { name: 'Push A' }).tap();
	await page.getByRole('button', { name: 'Routine options' }).tap();
	await page.getByRole('button', { name: 'Delete routine' }).tap();
	await page.getByRole('button', { name: 'Yes, delete it' }).tap();
	await expect(page.getByRole('status')).toHaveText('Routine deleted.');
	await backedUp(page);

	const answer = second.waitForResponse('**/api/sync');
	await comeBack(second);
	await answer;
	await expect
		.poll(async () => {
			await addDatabase(second);
			return second.evaluate(async () => {
				const db = await gymdrnDatabase.openDatabase();
				const { length } = await db.list('routines');
				db.close();
				return length;
			});
		})
		.toBe(0);
	await second
		.getByRole('region', { name: 'Barbell Squat' })
		.getByRole('button', { name: 'Add set' })
		.tap();
	await expect(second.getByText('This routine is no longer here.')).toBeVisible();
	await backedUp(second);
	await page.goto('/workout');
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await context.close();
});

test('routines moved on one phone move on the other, and a tap meant for the old one starts nothing', async ({
	page,
	browser,
	request,
	baseURL,
}) => {
	const { second, context, backedUp } = await twoPhones(page, browser, request, baseURL, [
		...['Push A', 'Pull A', 'Legs'],
	]);
	await second.goto('/workout');
	await expect(second.getByRole('button', { name: 'Start Push A' })).toBeVisible();
	await page.goto('/routines');
	await page.getByRole('button', { name: 'Move Legs up' }).tap();
	await page.getByRole('button', { name: 'Move Legs up' }).tap();
	await expect(page.getByRole('main').getByRole('listitem').first()).toContainText('Legs');
	await backedUp(page);

	// Taps the big button in the same moment as what is on it changes.
	await second.evaluate(() => {
		const button = document.querySelector<HTMLElement>('[data-start]');
		new MutationObserver((_, observer) => {
			if (!button?.textContent?.includes('Legs')) return;
			observer.disconnect();
			button.click();
		}).observe(document.body, { subtree: true, childList: true, characterData: true });
	});
	await comeBack(second);
	await expect(second.getByRole('button', { name: 'Start Legs' })).toBeVisible();
	await second.waitForTimeout(500);
	await expect(title(second)).toHaveText('Workout');
	await expect(second.getByRole('button', { name: 'Finish' })).toHaveCount(0);
	await second.getByRole('button', { name: 'Start Legs' }).tap();
	await expect(second.getByRole('button', { name: 'Finish', exact: true })).toBeVisible();

	await context.close();
});

async function startSquats(page: Page) {
	await page.goto('/workout');
	await page.getByRole('button', { name: 'Start workout' }).tap();
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Barbell Squat');
	await page
		.getByRole('main')
		.getByRole('listitem')
		.getByText('Barbell Squat', { exact: true })
		.tap();
	const squats = page.getByRole('region', { name: 'Barbell Squat', exact: true });
	await expect(squats).toBeVisible();
	const rows = squats.getByRole('group', { name: /^Set \d+$/ });
	while ((await rows.count()) < 5) {
		const before = await rows.count();
		await squats.getByRole('button', { name: 'Add set' }).tap();
		await expect(rows).toHaveCount(before + 1);
	}
	for (let index = 0; index < 5; index++) {
		await rows.nth(index).getByRole('textbox', { name: 'Weight (kg)' }).fill('80');
		await rows.nth(index).getByRole('textbox', { name: 'Reps', exact: true }).fill('5');
	}
	return rows;
}

async function markWhileSyncing(page: Page, context: BrowserContext, start: () => Promise<void>) {
	const rows = await startSquats(page);
	const cdp = await context.newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
	let answers = 0;
	page.on('response', (response) => {
		if (response.url().endsWith('/api/sync')) answers++;
	});
	await start();
	const times: number[] = [];
	const during: boolean[] = [];
	for (let index = 0; index < 5; index++) {
		const before = answers;
		await expect.poll(() => answers, { timeout: 20_000 }).toBeGreaterThan(before);
		times.push(
			await timeToMark(page, rows.nth(index).getByRole('button', { name: 'Done', exact: true })),
		);
		const after = answers;
		during.push(
			await expect
				.poll(() => answers, { timeout: 5000 })
				.toBeGreaterThan(after)
				.then(
					() => true,
					() => false,
				),
		);
	}
	const median = [...times].sort((a, b) => a - b)[2] ?? Number.POSITIVE_INFINITY;
	console.log(
		`marking a set done while syncing: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`,
	);
	expect(median).toBeLessThan(DONE_MS);
	// Otherwise this measured nothing.
	expect(during.filter(Boolean).length).toBeGreaterThanOrEqual(3);
}

test('marking a set done answers in under 100 ms while 5 years of workouts go up and come down', async ({
	page,
	context,
	browser,
	baseURL,
	request,
}) => {
	test.setTimeout(240_000);
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	// So that it is still going on while the sets are marked.
	const slowly = async (one: BrowserContext) => {
		const gate = { open: false };
		await one.route('**/api/sync', async (route) => {
			while (!gate.open) await new Promise((resolve) => setTimeout(resolve, 50));
			await new Promise((resolve) => setTimeout(resolve, 150));
			await route.continue();
		});
		return gate;
	};

	const up = await slowly(context);
	await page.goto('/workout');
	await seedFiveYears(page);
	await signIn(page, code);
	await markWhileSyncing(page, context, async () => {
		up.open = true;
	});
	await context.unrouteAll({ behavior: 'wait' });
	await page.goto('/settings/account');
	await expect(status(page)).toContainText('Everything else is backed up', { timeout: 60_000 });

	const newPhone = await browser.newContext({ ...devices['Pixel 7'], baseURL });
	const second = await newPhone.newPage();
	const down = await slowly(newPhone);
	await second.goto('/workout');
	await signIn(second, await owner.newCode(id));
	await markWhileSyncing(second, newPhone, async () => {
		down.open = true;
	});
	await newPhone.unrouteAll({ behavior: 'wait' });
	await second.goto('/settings/account');
	await expect(status(second)).toContainText('Everything else is backed up', { timeout: 60_000 });
	const count = await second.evaluate(async () => {
		const db = await new Promise<IDBDatabase>((resolve) => {
			const open = indexedDB.open('gymdrn');
			open.onsuccess = () => resolve(open.result);
		});
		const total = await new Promise<number>((resolve) => {
			const request = db.transaction('sets').objectStore('sets').count();
			request.onsuccess = () => resolve(request.result);
		});
		db.close();
		return total;
	});
	expect(count).toBe(26_000 + 5);
	await newPhone.close();
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`${colorScheme}, ${locale}`, () => {
			test.use({ locale, colorScheme, viewport: { width: 360, height: 740 } });

			test('the account screens are accessible and fit', async ({ page }) => {
				const check = async (what: string) => {
					await page.waitForTimeout(400);
					const { violations } = await scan(page);
					expect(violations, what).toEqual([]);
					const wider = await page.evaluate(
						() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
					);
					expect(wider, what).toBeLessThanOrEqual(0);
				};
				const pt = locale === 'pt-BR';
				await page.goto('/settings/account');
				const field = page.getByRole('textbox', {
					name: pt ? 'Código de convite' : 'Invite code',
				});
				await expect(field).toBeVisible();
				await check('signed out');
				await field.fill('0000');
				await page.getByRole('button', { name: pt ? 'Entrar' : 'Sign in', exact: true }).tap();
				await expect(page.getByRole('alert')).toBeVisible();
				await check('wrong code');
				await field.fill(await newOwnerCode());
				await page.getByRole('button', { name: pt ? 'Entrar' : 'Sign in', exact: true }).tap();
				await expect(
					page.getByRole('button', { name: pt ? 'Sair da conta' : 'Sign out' }),
				).toBeVisible();
				await check('signed in');
				await page
					.getByRole('link', { name: pt ? 'Pessoas e celulares' : 'People and phones' })
					.tap();
				await expect(page.getByTestId('person').first()).toBeVisible();
				await check('people');
				await page.getByRole('button', { name: pt ? 'Convidar alguém' : 'Invite someone' }).tap();
				await check('invite');
			});
		});
	}
}
