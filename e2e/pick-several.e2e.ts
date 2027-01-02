import { expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase } from './support/database';

const PICKED = ['Plank', 'Barbell Squat', 'Face Pull'];

const main = (page: Page) => page.getByRole('main');
const link = (page: Page, name: string) => page.getByRole('link', { name });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const box = (page: Page, name: string) =>
	page.getByRole('checkbox', { name: `Pick ${name}`, exact: true });
/** The titles of the exercises, on the workout and on the routine. */
const headings = (page: Page) => main(page).getByRole('heading', { level: 2 });
const search = (page: Page, text: string) => page.getByRole('searchbox').fill(text);

/** Every write fails while `data-full` is on the page, wherever it goes. */
async function failWrites(page: Page) {
	await page.addInitScript(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (...args) {
			const request = put.apply(this, args);
			if ('full' in document.documentElement.dataset) {
				request.addEventListener('success', () => this.transaction.abort());
			}
			return request;
		};
	});
}

async function pick(page: Page, names: string[]) {
	for (const name of names) {
		await search(page, name);
		await box(page, name).tap();
		await expect(box(page, name)).toBeChecked();
	}
}

async function openFromWorkout(page: Page) {
	await page.goto('/workout');
	await button(page, 'Start workout').tap();
	await link(page, 'Add exercise').tap();
}

async function openFromRoutine(page: Page) {
	await page.goto('/workout');
	await link(page, 'New routine').tap();
	await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Push A');
	await button(page, 'Continue').tap();
	await link(page, 'Add exercise').tap();
}

async function openFromSavedRoutine(page: Page) {
	await openFromRoutine(page);
	await main(page).getByRole('listitem').first().getByRole('button').tap();
	await button(page, 'Save routine').tap();
	await expect(button(page, 'Start Push A')).toBeVisible();
	await addDatabase(page);
	await page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const [routine] = await db.list('routines');
		if (routine) await db.save({ routines: [{ ...routine, exercises: [] }] });
		db.close();
		location.href = `/routines/${routine?.id}/add`;
	});
}

for (const [where, open, title] of [
	['workout', openFromWorkout, 'Workout'],
	['new routine', openFromRoutine, 'Push A'],
	['saved routine', openFromSavedRoutine, 'Push A'],
] as const) {
	test(`several picked exercises go into the ${where} in the order tapped`, async ({ page }) => {
		await open(page);
		await pick(page, PICKED);
		await button(page, 'Add 3 exercises').tap();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
		await expect(headings(page)).toHaveText(PICKED);
		await expect(page.getByRole('region', { name: 'Plank' })).toBeInViewport();
		await page.reload();
		await expect(headings(page)).toHaveText(PICKED);
	});

	test(`picked exercises the ${where} could not save stay picked, to try again`, async ({
		page,
	}) => {
		await failWrites(page);
		await open(page);
		await pick(page, PICKED);
		await page.evaluate(() => document.documentElement.setAttribute('data-full', ''));
		await button(page, 'Add 3 exercises').tap();
		await expect(page.getByRole('alert')).toHaveText('Couldn’t add these exercises. Try again.');
		await page.evaluate(() => document.documentElement.removeAttribute('data-full'));
		await box(page, 'Face Pull').tap();
		await expect(page.getByRole('alert')).toHaveCount(0);
		await box(page, 'Face Pull').tap();
		await button(page, 'Add 3 exercises').tap();
		await expect(headings(page)).toHaveText(PICKED);
	});

	test(`adding one exercise to the ${where} is still a single tap`, async ({ page }) => {
		await open(page);
		await main(page).getByRole('listitem').first().getByRole('button').tap();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
		await expect(headings(page)).toHaveCount(1);
	});

	test(`a new exercise joins what was picked for the ${where}`, async ({ page }) => {
		await open(page);
		await pick(page, ['Plank', 'Face Pull']);
		await search(page, 'Sled zzz');
		await link(page, 'Create “Sled zzz”').tap();
		await button(page, 'Save').tap();
		await expect(headings(page)).toHaveText(['Plank', 'Face Pull', 'Sled zzz']);
	});
}

test('while picking, a row picks too, taking one out moves the others up', async ({ page }) => {
	await openFromWorkout(page);
	await main(page).getByRole('listitem').first().getByRole('button').tap();
	await link(page, 'Add exercise').tap();
	const rows = main(page).getByRole('listitem');
	const added = rows.filter({ hasText: 'Added' }).first();
	await expect(added.getByRole('checkbox')).toHaveCount(0);
	await rows.nth(1).getByRole('checkbox').tap();
	await rows.nth(2).getByRole('button').tap();
	await rows.nth(3).getByRole('button').tap();
	await expect(button(page, 'Add 3 exercises')).toBeVisible();
	await expect(page.getByRole('navigation')).toHaveCount(0);
	await expect(added.getByRole('button')).toBeDisabled();
	await expect(rows.nth(3).locator('[data-order]')).toHaveAttribute('data-order', '3');
	await rows.nth(1).getByRole('button').tap();
	await expect(rows.nth(3).locator('[data-order]')).toHaveAttribute('data-order', '2');
	await expect(button(page, 'Add 2 exercises')).toBeVisible();
	await button(page, 'Clear').tap();
	await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
	await expect(page.getByRole('navigation')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('what was picked is forgotten when the list is left', async ({ page }) => {
	await openFromWorkout(page);
	await pick(page, ['Plank']);
	await main(page).getByRole('link', { name: 'Workout', exact: true }).tap();
	await link(page, 'Add exercise').tap();
	await expect(page.getByRole('searchbox')).toBeVisible();
	await expect(button(page, 'Add 1 exercise')).toHaveCount(0);
	await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`${colorScheme}, ${locale}`, () => {
			test.use({ colorScheme, locale, viewport: { width: 360, height: 740 } });
			test('picking fits a small phone and is accessible', async ({ page }) => {
				await page.goto('/workout');
				await page.getByRole('button', { name: /^(Start|Começar)/ }).tap();
				await page.getByRole('link', { name: /^(Add|Adicionar) exerc/ }).tap();
				const boxes = page.getByRole('checkbox');
				for (const index of [0, 1, 2]) await boxes.nth(index).tap();
				const { violations } = await scan(page);
				expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
				const targets = page.locator('.pick-bar button, .exercise-pick');
				for (const target of await targets.all()) {
					const area = await target.boundingBox();
					expect(area?.height).toBeGreaterThanOrEqual(44);
					expect(area?.width).toBeGreaterThanOrEqual(44);
				}
				const add = page.getByRole('button', { name: /^(Add|Adicionar) 3/ });
				expect(await add.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
				expect((await add.boundingBox())?.height).toBeLessThan(60);
			});
		});
	}
}
