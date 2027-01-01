import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase, seedFiveYears } from './support/database';
import { tooWide } from './support/layout';
import { seed } from './support/places';

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const main = (page: Page) => page.getByRole('main');
const tab = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });
const gauge = (page: Page) => main(page).locator('p').filter({ hasText: 'kcal left' }).first();
const back = (page: Page) =>
	page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

const MID_RANGE_PHONE = 4;
const START_MS = 350;
const MEALS = ['Breakfast', 'Lunch'].map((name, at) => ({
	...{ id: name, name },
	foods: [
		{ id: `${name}-food`, name: `${name} food`, amount: 1, unit: '', kcal: 300, protein: 20 + at },
	],
}));

async function addDiet(page: Page) {
	await addDatabase(page);
	await page.evaluate((meals) => gymdrnDatabase.addDiet({ id: 'diet', name: 'Cut', meals }), MEALS);
}

/** A workout of the routine "Pull", finished at that time. */
async function addFinished(page: Page, finishedAt: number, id = 'done') {
	await addDatabase(page);
	await page.evaluate(
		async ([finishedAt, id]) => {
			const db = await gymdrnDatabase.openDatabase();
			const startedAt = finishedAt - 60_000;
			await db.save({
				workouts: [{ id, name: 'Pull', exerciseIds: [], startedAt, finishedAt }],
			});
			db.close();
		},
		[finishedAt, id] as const,
	);
}

/** Dark buttons: the next thing to do. */
const mainButtons = (page: Page) =>
	page.evaluate(() => {
		const probe = document.body.appendChild(document.createElement('i'));
		probe.style.backgroundColor = 'var(--color-primary)';
		const dark = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return [...document.querySelectorAll<HTMLElement>('main :is(a, button)')]
			.filter((one) => one.checkVisibility() && getComputedStyle(one).backgroundColor === dark)
			.map((one) => one.textContent.trim());
	});

async function goOffline(page: Page, context: BrowserContext) {
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await context.setOffline(true);
}

test('the app opens on Today, or in the workout under way, with no signal', async ({
	page,
	context,
}) => {
	await seed(page, { open: false });
	await page.goto('/');
	await goOffline(page, context);
	await page.reload();
	await expect(title(page)).toHaveText('Today');
	await button(page, 'Start Pull').tap();
	await expect(page).toHaveURL('/workout');
	await expect(page.getByRole('region', { name: 'Barbell Squat' })).toBeVisible();

	await page.goto('/');
	await expect(page).toHaveURL('/workout');
	await expect(page.getByRole('region', { name: 'Barbell Squat' })).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);

	// Only opening the app goes there: Today is still a screen of its own.
	await button(page, 'Go to another screen').tap();
	await page.getByRole('dialog').getByRole('link', { name: 'Today' }).tap();
	await expect(title(page)).toHaveText('Today');
	await expect(main(page)).toContainText('Workout under way');
	expect(await mainButtons(page)).toEqual(['Continue workout']);
	await page.getByRole('link', { name: 'Continue workout' }).tap();
	await expect(page.getByRole('region', { name: 'Barbell Squat' })).toBeVisible();
});

test('the installed app starts at an address that opens Today', async ({ page, request }) => {
	const { start_url } = (await (await request.get('/manifest.webmanifest')).json()) as {
		start_url: string;
	};
	await page.goto(start_url);
	await expect(title(page)).toHaveText('Today');
});

test('a phone that does not answer still gets a screen', async ({ page }) => {
	await page.addInitScript(() => {
		const { open } = IDBFactory.prototype;
		IDBFactory.prototype.open = function () {
			const request = open.call(this, 'never');
			for (const type of ['upgradeneeded', 'success']) {
				request.addEventListener(type, (event) => event.stopImmediatePropagation());
			}
			return request;
		};
	});
	await page.goto('/');
	await expect(title(page)).toHaveText('Today');
	await expect(page.locator('[data-skeleton]')).toHaveCount(2);
});

test('a meal ticked on one screen is ticked on the other', async ({ page }) => {
	await page.goto('/settings');
	await addDiet(page);
	await page.goto('/');
	await expect(gauge(page)).toContainText('600');
	await button(page, 'Ate it').tap();
	await expect(gauge(page)).toContainText('300');
	await expect(main(page)).toContainText('Breakfast eaten.');
	await tab(page, 'Nutrition').tap();
	await expect(main(page).getByRole('button', { name: /^Breakfast.*Eaten/s })).toBeVisible();
	await expect(gauge(page)).toContainText('300');
	// Sooner than this it would count as a double tap.
	await page.waitForTimeout(400);
	await button(page, 'Ate it').tap();
	await expect(main(page)).toContainText('That’s all for today');
	await tab(page, 'Today').tap();
	await expect(main(page)).toContainText('You ate every meal of your diet.');
	await button(page, 'Undo').tap();
	await expect(gauge(page)).toContainText('300');
	await page.reload();
	await expect(gauge(page)).toContainText('300');
	await expect(main(page)).toContainText('Lunch food');
});

test('there is one dark button: the workout first, then the meal', async ({ page }) => {
	await seed(page, { open: false });
	await addDiet(page);
	await page.goto('/');
	await expect(button(page, 'Ate it')).toBeVisible();
	await expect.poll(() => mainButtons(page)).toEqual(['Start Pull']);
	await addFinished(page, Date.now());
	await page.reload();
	await expect(page.getByRole('link', { name: 'Pull done' })).toBeVisible();
	await expect.poll(() => mainButtons(page)).toEqual(['Ate it']);
	await page.getByRole('link', { name: 'Pull done' }).tap();
	await expect(page).toHaveURL('/history/done');
});

test('with nothing saved there are no empty boxes', async ({ page }) => {
	await page.goto('/');
	await expect(main(page)).toContainText('Make your first routine');
	await expect(main(page)).not.toContainText('kcal');
	expect(await mainButtons(page)).toEqual(['New routine']);
	await page.getByRole('link', { name: 'Follow a diet' }).tap();
	await expect(page.getByRole('link', { name: 'Make a diet' })).toBeVisible();
	await tab(page, 'Today').tap();
	await button(page, 'Start empty workout').tap();
	await expect(page.getByRole('link', { name: 'Add exercise' })).toBeVisible();
});

test('a routine half made is offered again', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('link', { name: 'New routine' }).tap();
	await page.getByRole('textbox', { name: 'Name' }).fill('Legs B');
	await button(page, 'Continue').tap();
	await expect(title(page)).toHaveText('Legs B');
	await page.goto('/');
	await page.getByRole('link', { name: 'Continue making Legs B' }).tap();
	await expect(title(page)).toHaveText('Legs B');
});

test('after midnight nothing of yesterday counts, also if the phone slept', async ({ page }) => {
	await page.clock.install({ time: new Date(2027, 0, 1, 23, 50) });
	await seed(page, { open: false });
	await addDiet(page);
	await addFinished(page, new Date(2027, 0, 1, 23).getTime());
	await page.goto('/');
	await button(page, 'Ate it').tap();
	await expect(gauge(page)).toContainText('300');
	await expect(page.getByRole('link', { name: 'Pull done' })).toBeVisible();
	await page.clock.runFor('11:00');
	await expect(gauge(page)).toContainText('600');
	await expect(button(page, 'Start Pull')).toBeVisible();

	await addFinished(page, new Date(2027, 0, 2, 0, 1).getTime(), 'second');
	await back(page);
	await expect(page.getByRole('link', { name: 'Pull done' })).toBeVisible();
	await page.clock.setSystemTime(new Date(2027, 0, 3, 8));
	await back(page);
	await expect(button(page, 'Start Pull')).toBeVisible();
});

test('a change that arrives by sync shows, and a tap meant for the old one does nothing', async ({
	page,
}) => {
	await seed(page, { open: false });
	await page.goto('/');
	await expect(button(page, 'Start Pull')).toBeVisible();
	await addDatabase(page);
	const opened = await page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const routine = await db.get('routines', 'routine');
		if (!routine) throw new Error('No routine');
		await db.save({
			routines: [{ ...routine, id: 'push', name: 'Push', order: -1 }],
		});
		dispatchEvent(new Event('gymdrn:received'));
		const start = () =>
			[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Start Push');
		while (!start()) await new Promise(requestAnimationFrame);
		start()?.click();
		await new Promise((done) => setTimeout(done, 300));
		const open = await db.openWorkout();
		db.close();
		return !!open;
	});
	expect(opened).toBe(false);
	await page.waitForTimeout(200);
	await button(page, 'Start Push').tap();
	await expect(page).toHaveURL('/workout');
	await expect(page.getByRole('region', { name: 'Barbell Squat' })).toBeVisible();
});

test('what cannot be read says so, and can be tried again', async ({ page }) => {
	await seed(page, { open: false });
	await addDiet(page);
	await page.addInitScript(() => {
		const real = IDBObjectStore.prototype.getAll;
		IDBObjectStore.prototype.getAll = function (...args) {
			const broken = ['diets', 'routines'].includes(this.name) && !('fixed' in globalThis);
			if (broken) throw new Error('broken');
			return real.apply(this, args);
		};
		const index = IDBIndex.prototype.getAll;
		IDBIndex.prototype.getAll = function (...args) {
			if (this.objectStore.name === 'routines' && !('fixed' in globalThis))
				throw new Error('broken');
			return index.apply(this, args);
		};
	});
	await page.goto('/');
	await expect(page.getByRole('alert')).toHaveCount(2);
	await page.evaluate(() => Object.assign(globalThis, { fixed: true }));
	await button(page, 'Try again').first().tap();
	await expect(button(page, 'Start Pull')).toBeVisible();
	await button(page, 'Try again').tap();
	await expect(button(page, 'Ate it')).toBeVisible();
});

test('a start that fails says so, and the next one works', async ({ page }) => {
	await seed(page, { open: false });
	await page.goto('/');
	await expect(button(page, 'Start Pull')).toBeVisible();
	await page.evaluate(() => {
		const real = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = () => {
			IDBObjectStore.prototype.put = real;
			throw new DOMException('full', 'QuotaExceededError');
		};
	});
	await button(page, 'Start Pull').tap();
	await expect(page.getByRole('alert')).toHaveText('Couldn’t start a workout. Try again.');
	await button(page, 'Start Pull').tap();
	await expect(page).toHaveURL('/workout');
	await expect(page.getByRole('region', { name: 'Barbell Squat' })).toBeVisible();
});

test('Start opens the workout as fast as on Workout, with 5 years of data', async ({
	page,
	context,
}) => {
	test.setTimeout(90_000);
	await seed(page, { open: false });
	await seedFiveYears(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	const cdp = await context.newCDPSession(page);
	const times: Record<string, number[]> = { '/': [], '/workout': [] };
	for (let run = 0; run < 5; run++) {
		for (const path of ['/workout', '/']) {
			await page.goto(path);
			await expect(button(page, 'Start Pull')).toBeVisible();
			await page.waitForTimeout(1000);
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
			const ms = await page.evaluate(async () => {
				const start = [...document.querySelectorAll('button')].find(
					(b) => b.textContent?.trim() === 'Start Pull',
				);
				const from = performance.now();
				start?.click();
				while (!document.querySelector('main:not([hidden]) fieldset')) {
					await new Promise(requestAnimationFrame);
				}
				return performance.now() - from;
			});
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
			times[path]?.push(ms);
			await page.evaluate(async () => {
				const open = indexedDB.open('gymdrn');
				await new Promise((done) => {
					open.onsuccess = done;
				});
				const tx = open.result.transaction('workouts', 'readwrite');
				const store = tx.objectStore('workouts');
				store.getAll().onsuccess = ({ target }) => {
					for (const row of (target as IDBRequest<{ id: string; finishedAt: number }[]>).result) {
						if (row.finishedAt === 0) store.delete(row.id);
					}
				};
				await new Promise((done) => {
					tx.oncomplete = done;
				});
				open.result.close();
			});
		}
	}
	const middle = (path: string) => times[path]?.sort((a, b) => a - b)[2] ?? Infinity;
	console.log(
		`start: ${middle('/').toFixed(0)} ms on Today, ${middle('/workout').toFixed(0)} ms on Workout`,
	);
	expect(middle('/')).toBeLessThan(START_MS);
});

for (const language of ['en', 'pt']) {
	for (const colorScheme of ['light', 'dark'] as const) {
		test(`every state passes the checks in ${language}, ${colorScheme}`, async ({ page }) => {
			await page.emulateMedia({ colorScheme });
			await page.addInitScript((value) => localStorage.setItem('language', value), language);
			const check = async () => {
				await page.goto('/settings');
				await page.goto('/');
				await expect(page.locator('main :is(section, h2)').first()).toBeVisible();
				await expect(page.locator('[data-skeleton]')).toHaveCount(0);
				expect((await scan(page)).violations).toEqual([]);
				for (const width of [320, 1440]) {
					await page.setViewportSize({ width, height: 800 });
					expect(await tooWide(page)).toBe('');
				}
				await page.setViewportSize({ width: 390, height: 800 });
			};
			await check();
			await seed(page, { open: false });
			await addDiet(page);
			await check();
			await addFinished(page, Date.now());
			await check();
		});
	}
}
