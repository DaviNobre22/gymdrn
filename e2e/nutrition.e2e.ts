import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase } from './support/database';
import { tooWide } from './support/layout';

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const field = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('textbox', { name, exact: true });
/** The big number, with the words under it. */
const gauge = (page: Page, text: string) =>
	page.getByRole('main').locator('p').filter({ hasText: text }).first();

const food = (id: string, name: string, kcal: number, protein: number) => ({
	...{ id, name, amount: 100, unit: 'g', kcal, protein },
});
const DIET = {
	id: 'diet',
	name: 'Cut',
	meals: [
		{ id: 'breakfast', name: 'Breakfast', foods: [food('eggs', 'Eggs', 200, 20)] },
		{ id: 'lunch', name: 'Lunch', foods: [food('rice', 'Rice', 300, 10)] },
	],
};

async function withDiet(page: Page) {
	await page.goto('/settings');
	await addDatabase(page);
	await page.evaluate((diet) => gymdrnDatabase.addDiet(diet), DIET);
	await page.goto('/nutrition');
	await expect(button(page, 'Ate it')).toBeVisible();
}

/** Another tab keeps the diets to itself until the returned function is called. */
async function holdDiets(context: BrowserContext) {
	const other = await context.newPage();
	await other.goto('/settings');
	await other.evaluate(
		() =>
			new Promise<void>((started) => {
				const opening = indexedDB.open('gymdrn');
				opening.onsuccess = () => {
					const db = opening.result;
					const store = db.transaction('diets', 'readwrite').objectStore('diets');
					const wait = () => {
						if ('released' in globalThis) db.close();
						else store.count().onsuccess = wait;
					};
					wait();
					started();
				};
			}),
	);
	return async () => {
		await other.evaluate(() => Object.assign(globalThis, { released: true }));
		await other.close();
	};
}

/** From here every write to the phone fails, as with a full disk. */
const breakWrites = (page: Page) =>
	page.evaluate(() => {
		const real = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = () => {
			throw new DOMException('full', 'QuotaExceededError');
		};
		Object.assign(globalThis, {
			repair: () => {
				IDBObjectStore.prototype.put = real;
			},
		});
	});

test('a diet is written once, and ticked with one tap with no signal', async ({
	page,
	context,
}) => {
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await context.setOffline(true);

	await page.getByRole('link', { name: 'Nutrition' }).tap();
	await page.getByRole('link', { name: 'Make a diet' }).tap();
	await expect(title(page)).toHaveText('Your diet');
	await page.getByRole('textbox', { name: 'Name' }).pressSequentially('Summer cut');

	await button(page, 'Add a food to Breakfast').tap();
	await expect(field(page, 'Food')).toBeFocused();
	await field(page, 'Food').fill('Eggs');
	await button(page, 'Add a food').tap();
	await expect(page.getByRole('alert')).toBeVisible();
	await field(page, 'Amount').fill('3');
	await field(page, 'Unit').fill('');
	await field(page, 'kcal').fill('215');
	await field(page, 'Protein (g)').fill('18,5');
	await button(page, 'Add and write another').tap();
	await expect(page.getByRole('dialog')).toContainText('Eggs added.');
	await field(page, 'Food').fill('Bread');
	await field(page, 'kcal').fill('85');
	await button(page, 'Add a food').tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(button(page, /^Eggs/)).toContainText('× 3');

	await button(page, 'Add a food to Dinner').tap();
	await field(page, 'Food').fill('Rice');
	await field(page, 'Amount').fill('150');
	await field(page, 'kcal').fill('300');
	await button(page, 'Add a food').tap();
	await page.getByRole('link', { name: 'Done' }).tap();

	await expect(page.getByRole('main')).toContainText('Summer cut');
	await expect(gauge(page, 'kcal left')).toContainText('600');
	await button(page, 'Ate it').tap();
	await expect(page.getByRole('main')).toContainText('Breakfast eaten.');
	await page.reload();
	await expect(gauge(page, 'kcal left')).toContainText('300');
	await expect(gauge(page, 'of 19 g protein')).toContainText('19 g');
	await expect(page.getByRole('region', { name: 'Next meal' })).toContainText('Dinner');
	await button(page, 'Ate it').tap();
	await expect(page.getByRole('main')).toContainText('That’s all for today');
});

test('a tick can be undone, by the message and later', async ({ page }) => {
	await withDiet(page);
	await button(page, 'Ate it').tap();
	await button(page, 'Undo').tap();
	await expect(gauge(page, 'kcal left')).toContainText('500');
	await button(page, 'Ate it').tap();
	await button(page, /^Breakfast.*Eaten/s).tap();
	await button(page, 'I didn’t eat it').tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.reload();
	await expect(gauge(page, 'kcal left')).toContainText('500');
});

test('another amount today leaves the diet as it was', async ({ page }) => {
	await withDiet(page);
	await button(page, 'Change').tap();
	await page.getByRole('dialog').getByRole('button', { name: /^Eggs/ }).tap();
	await field(page, 'Amount').fill('150');
	await expect(field(page, 'kcal')).toHaveValue('300');
	await expect(field(page, 'Protein (g)')).toHaveValue('30');
	await button(page, 'Done').tap();
	await button(page, 'Ate it').last().tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await button(page, 'Ate something else').tap();
	await field(page, 'Food').fill('Pizza');
	await field(page, 'kcal').fill('400');
	await button(page, 'Add').tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.reload();
	await expect(gauge(page, 'kcal over')).toContainText('200');
	await expect(button(page, /^Outside the diet.*Eaten/s)).toContainText('Pizza');
	await page.getByRole('link', { name: 'Change diet' }).tap();
	await expect(button(page, /^Eggs/)).toContainText('100 g');
});

test('changing the diet keeps the meal already ticked', async ({ page }) => {
	await withDiet(page);
	await button(page, 'Ate it').tap();
	await page.getByRole('link', { name: 'Change diet' }).tap();
	await button(page, 'Options for Breakfast').tap();
	await button(page, 'Remove meal').tap();
	await expect(page.getByRole('heading', { name: 'Breakfast' })).toHaveCount(0);
	await button(page, 'Undo').tap();
	await expect(page.getByRole('heading', { level: 2 })).toHaveText([
		...['Each day', 'Breakfast', 'Lunch'],
	]);
	await button(page, 'Options for Breakfast').tap();
	await button(page, 'Remove meal').tap();
	await button(page, /^Rice/).tap();
	await field(page, 'Amount').fill('200');
	await button(page, 'Save').tap();
	await page.getByRole('link', { name: 'Done' }).tap();
	await expect(button(page, /^Breakfast.*Eaten/s)).toBeVisible();
	// The diet is now 600 kcal, and 200 were eaten.
	await expect(gauge(page, 'kcal left')).toContainText('400');
});

test('meals change places, and a removed diet comes back', async ({ page }) => {
	await withDiet(page);
	await page.getByRole('link', { name: 'Change diet' }).tap();
	await button(page, 'Options for Lunch').tap();
	await button(page, 'Move up').tap();
	await expect(page.getByRole('heading', { level: 2 })).toHaveText([
		...['Each day', 'Lunch', 'Breakfast'],
	]);
	await button(page, 'Remove diet').tap();
	await expect(page.getByRole('link', { name: 'Make a diet' })).toBeVisible();
	await button(page, 'Undo').tap();
	await expect(page.getByRole('region', { name: 'Next meal' })).toContainText('Lunch');
});

test('after midnight the day starts again from the diet', async ({ page }) => {
	await page.clock.install({ time: new Date(2027, 0, 1, 23, 50) });
	await withDiet(page);
	await button(page, 'Ate it').tap();
	await expect(gauge(page, 'kcal left')).toContainText('300');
	await page.clock.runFor('11:00');
	await expect(gauge(page, 'kcal left')).toContainText('500');
	await expect(page.getByRole('region', { name: 'Next meal' })).toContainText('Breakfast');
});

test('a day that ended while the phone slept starts again when the app is back', async ({
	page,
}) => {
	await page.clock.install({ time: new Date(2027, 0, 1, 20) });
	await withDiet(page);
	await button(page, 'Ate it').tap();
	await expect(gauge(page, 'kcal left')).toContainText('300');
	// Left open over the night: what it saves still belongs to the day it was opened in.
	await button(page, /^Breakfast.*Eaten/s).tap();
	// The timers of a sleeping phone don't run.
	await page.clock.setSystemTime(new Date(2027, 0, 2, 8));
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(gauge(page, 'kcal left')).toContainText('500');
	await page.getByRole('dialog').getByRole('button', { name: /^Eggs/ }).tap();
	await field(page, 'Amount').fill('50');
	await button(page, 'Done').tap();
	await button(page, 'Save for today').tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.reload();
	await expect(gauge(page, 'kcal left')).toContainText('500');
	await addDatabase(page);
	const days = await page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		return db.transact(['days'], 'readonly', undefined, (tx) => tx.objectStore('days').getAll());
	});
	expect(days).toMatchObject([{ id: '2027-01-01', meals: [{ foods: [{ kcal: 100 }] }] }]);
});

test('what was eaten stays in sight without a diet', async ({ page }) => {
	await withDiet(page);
	await button(page, 'Ate it').tap();
	await page.getByRole('link', { name: 'Change diet' }).tap();
	await button(page, 'Remove diet').tap();
	await expect(page.getByRole('link', { name: 'Make a diet' })).toBeVisible();
	await button(page, /^Breakfast.*Eaten/s).tap();
	await button(page, 'I didn’t eat it').tap();
	await expect(button(page, /^Breakfast/)).toHaveCount(0);
});

test('a meal changed for today stays in sight when the diet loses its food', async ({ page }) => {
	await withDiet(page);
	await button(page, 'Change').tap();
	await page.getByRole('dialog').getByRole('button', { name: /^Eggs/ }).tap();
	await field(page, 'Amount').fill('150');
	await button(page, 'Done').tap();
	await button(page, 'Save for today').tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.getByRole('link', { name: 'Change diet' }).tap();
	for (const name of ['Eggs', 'Rice']) {
		await button(page, new RegExp(`^${name}`)).tap();
		await button(page, 'Remove food').tap();
		await expect(page.getByRole('dialog')).toHaveCount(0);
	}
	await page.getByRole('link', { name: 'Done' }).tap();
	await expect(page.getByRole('link', { name: 'Make a diet' })).toBeVisible();
	await expect(button(page, /^Breakfast/)).toContainText('300');
});

test('a double tap ticks one meal', async ({ page }) => {
	await withDiet(page);
	await button(page, 'Ate it').dblclick();
	await expect(page.getByRole('region', { name: 'Next meal' })).toContainText('Lunch');
	await page.waitForTimeout(300);
	await expect(gauge(page, 'kcal left')).toContainText('300');
});

test('both screens wait with their shapes, then show the diet', async ({ page, context }) => {
	await withDiet(page);
	for (const path of ['/nutrition', '/nutrition/diet']) {
		const release = await holdDiets(context);
		await page.bringToFront();
		await page.goto(path);
		await expect(page.locator('[data-skeleton]')).toBeVisible();
		await release();
		await expect(page.getByText('Lunch').first()).toBeVisible();
		await expect(page.locator('[data-skeleton]')).toHaveCount(0);
	}
});

test('nothing looks saved when the phone could not save it', async ({ page }) => {
	await withDiet(page);
	await breakWrites(page);
	await button(page, 'Ate it').tap();
	await expect(page.getByRole('alert')).toHaveText('Couldn’t save it. Try again.');
	await expect(gauge(page, 'kcal left')).toContainText('500');
	// Both in one go, so the second try is as quick as it gets.
	await page.evaluate(async () => {
		const eat = [...document.querySelectorAll('button')].find(
			(b) => b.textContent?.trim() === 'Ate it',
		);
		eat?.click();
		await new Promise((done) => setTimeout(done, 100));
		(globalThis as unknown as { repair: () => void }).repair();
		eat?.click();
	});
	await expect(gauge(page, 'kcal left')).toContainText('300');
	await breakWrites(page);
	await button(page, 'Ate something else').tap();
	await field(page, 'Food').fill('Pizza');
	await field(page, 'kcal').fill('400');
	await button(page, 'Add').tap();
	await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
	await expect(field(page, 'Food')).toHaveValue('Pizza');
	await page.evaluate(() => (globalThis as unknown as { repair: () => void }).repair());
	await button(page, 'Add').tap();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(gauge(page, 'kcal over')).toContainText('100');
});

test('a diet that cannot be read says so, and can be tried again', async ({ page }) => {
	await page.addInitScript(() => {
		const real = IDBObjectStore.prototype.getAll;
		IDBObjectStore.prototype.getAll = function (...args) {
			if (this.name === 'diets' && !('fixed' in globalThis)) throw new Error('broken');
			return real.apply(this, args);
		};
	});
	await page.goto('/nutrition');
	await expect(page.getByRole('alert')).toHaveText('Couldn’t load your diet.');
	await page.evaluate(() => Object.assign(globalThis, { fixed: true }));
	await button(page, 'Try again').tap();
	await expect(page.getByRole('link', { name: 'Make a diet' })).toBeVisible();
});

for (const language of ['en', 'pt']) {
	for (const colorScheme of ['light', 'dark'] as const) {
		test(`both screens pass the checks in ${language}, ${colorScheme}`, async ({ page }) => {
			await page.emulateMedia({ colorScheme });
			await page.addInitScript((value) => localStorage.setItem('language', value), language);
			await page.goto('/nutrition');
			await expect(title(page)).toBeVisible();
			expect((await scan(page)).violations).toEqual([]);
			await addDatabase(page);
			await page.evaluate((diet) => gymdrnDatabase.addDiet(diet), DIET);
			for (const path of ['/nutrition', '/nutrition/diet']) {
				await page.goto(path);
				await expect(page.getByText('Lunch').first()).toBeVisible();
				expect((await scan(page)).violations).toEqual([]);
				for (const width of [320, 1440]) {
					await page.setViewportSize({ width, height: 800 });
					expect(await tooWide(page)).toBe('');
				}
				await page.setViewportSize({ width: 390, height: 800 });
			}
		});
	}
}
