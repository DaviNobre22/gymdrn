import { expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase, openPhone } from './support/database';
import { still } from './support/motion';

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => main(page).getByRole('link', { name, exact: true });
const title = (page: Page, name: string) =>
	expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const headings = (page: Page) => main(page).getByRole('heading', { level: 2 });
const mainBar = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const name = (page: Page) => page.getByRole('textbox', { name: 'Name', exact: true });
const press = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
const closed = (page: Page) => expect(page.locator('dialog:visible')).toHaveCount(0);

/** The names of the routines on the phone, in their order, and what waits to be sent. */
async function saved(page: Page) {
	await addDatabase(page);
	return page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const routines = (await db.list('routines')).map(({ name }) => name);
		const waiting = await db.transact(['outbox'], 'readonly', undefined, (tx) =>
			tx.objectStore('outbox').count(),
		);
		db.close();
		return { routines, waiting };
	});
}

async function begin(page: Page, called = 'Legs B') {
	await page.goto('/workout');
	await link(page, 'New routine').tap();
	await title(page, 'New routine');
	await name(page).fill(called);
	await button(page, 'Continue').tap();
	await title(page, called);
}

async function add(page: Page, exercise: string, called = 'Legs B') {
	await link(page, 'Add exercise').tap();
	await title(page, 'Add exercise');
	await page.getByRole('searchbox').fill(exercise);
	await main(page).getByRole('listitem').getByText(exercise, { exact: true }).tap();
	await title(page, called);
	await expect(page.getByRole('region', { name: exercise, exact: true })).toBeInViewport();
}

/** Writes fail while `data-full` is on the page. */
async function limitWrites(page: Page) {
	await page.addInitScript(() => {
		for (const method of ['put', 'delete'] as const) {
			const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest;
			IDBObjectStore.prototype[method] = function (this: IDBObjectStore, ...args: unknown[]) {
				const request = real.apply(this, args);
				if (document.documentElement.dataset.full) {
					request.addEventListener('success', () => this.transaction.abort());
				}
				return request;
			} as never;
		}
	});
}
const setFull = (page: Page, full: boolean) =>
	page.evaluate((on) => {
		if (on) document.documentElement.dataset.full = 'yes';
		else delete document.documentElement.dataset.full;
	}, full);

/** From the next load on, the answer with the exercises people made never comes. */
async function neverAnswer(page: Page) {
	await page.addInitScript(() => {
		const { getAll } = IDBIndex.prototype;
		IDBIndex.prototype.getAll = function (this: IDBIndex, ...args: Parameters<typeof getAll>) {
			const request = getAll.apply(this, args);
			if (this.objectStore.name === 'customExercises') {
				request.addEventListener('success', (event) => event.stopImmediatePropagation());
			}
			return request;
		} as typeof getAll;
	});
}

test('a routine is made in one place, without the main bar, until it is saved', async ({
	page,
}) => {
	await page.goto('/workout');
	await expect(mainBar(page)).toBeVisible();
	await link(page, 'New routine').tap();
	await title(page, 'New routine');
	await expect(name(page)).toBeFocused();
	await expect(mainBar(page)).toHaveCount(0);
	await button(page, 'Continue').tap();
	await expect(main(page).getByRole('alert')).toHaveText('Give the routine a name.');
	await name(page).fill('  Legs B ');
	await page.keyboard.press('Enter');

	await title(page, 'Legs B');
	await expect(mainBar(page)).toHaveCount(0);
	await expect(main(page)).toContainText('No exercises yet.');
	await expect(main(page)).not.toContainText('0 exercises');
	await expect(button(page, 'Save routine')).toBeDisabled();
	// The list, a new exercise and back: all without the bar.
	await link(page, 'Add exercise').tap();
	await title(page, 'Add exercise');
	await expect(mainBar(page)).toHaveCount(0);
	await link(page, 'Legs B').tap();
	await title(page, 'Legs B');
	await add(page, 'Barbell Squat');
	await expect(mainBar(page)).toHaveCount(0);
	await link(page, 'Add exercise').tap();
	await page.getByRole('searchbox').fill('Sled zzz');
	await link(page, 'Create “Sled zzz”').tap();
	await title(page, 'New exercise');
	await expect(mainBar(page)).toHaveCount(0);
	await button(page, 'Save').tap();
	await title(page, 'Legs B');
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Sled zzz']);
	await expect(main(page)).toContainText('New routine · 2 exercises · 2 sets');
	// Not a routine yet: nothing to start, and nothing to send but the new exercise.
	await expect(page.getByRole('button', { name: /^Start/ })).toHaveCount(0);
	expect(await saved(page)).toEqual({ routines: [], waiting: 1 });

	await button(page, 'Save routine').tap();
	await title(page, 'Workout');
	await expect(page.getByRole('status')).toHaveText('Routine saved.');
	await expect(mainBar(page)).toBeVisible();
	await expect(button(page, 'Start Legs B')).toBeVisible();
	await expect(link(page, 'New routine')).toBeVisible();
	expect(await saved(page)).toEqual({ routines: ['Legs B'], waiting: 2 });
});

test('the bar of the new routine has the place and size of the main bar', async ({ page }) => {
	await page.goto('/workout');
	const before = await mainBar(page).boundingBox();
	await begin(page);
	await still(page);
	const save = await button(page, 'Save routine').boundingBox();
	const discard = await button(page, 'Discard').boundingBox();
	if (!before || !save || !discard) throw new Error('A bar is missing');
	// Inside the main bar's place, with its padding.
	expect(Math.abs(discard.x - before.x - 4)).toBeLessThanOrEqual(1);
	expect(Math.abs(save.x + save.width - (before.x + before.width - 4))).toBeLessThanOrEqual(1);
	expect(Math.abs(save.y - before.y - 4)).toBeLessThanOrEqual(1);
	expect(save.height).toBe(56);
	expect(save.width).toBeGreaterThan(discard.width);
});

test('an unfinished routine is still there after the app is closed', async ({ baseURL }) => {
	const phone = await openPhone(baseURL);
	try {
		let { page } = await phone.open();
		await begin(page);
		await add(page, 'Barbell Squat');
		await page.reload();
		await title(page, 'Legs B');
		await expect(headings(page)).toHaveText(['Barbell Squat']);
		await expect(mainBar(page)).toHaveCount(0);

		({ page } = await phone.open());
		await page.goto('/workout');
		await expect(button(page, 'Start workout')).toBeVisible();
		await expect(link(page, 'New routine')).toHaveCount(0);
		await page
			.getByRole('region', { name: 'Make your first routine' })
			.getByRole('link', { name: 'Continue making Legs B', exact: true })
			.tap();
		await title(page, 'Legs B');
		await add(page, 'Plank');
		await expect(headings(page)).toHaveText(['Barbell Squat', 'Plank']);
		// Any way to a new routine leads to the one that is not finished.
		await page.goto('/routines/new');
		await title(page, 'Legs B');
		await expect(headings(page)).toHaveCount(2);
		await button(page, 'Save routine').tap();
		await expect(button(page, 'Start Legs B')).toBeVisible();
		await expect(link(page, 'New routine')).toBeVisible();
	} finally {
		await phone.dispose();
	}
});

test('discarding asks first, and leaves nothing', async ({ page }) => {
	await page.goto('/workout');
	await link(page, 'New routine').tap();
	await name(page).fill('Legs B');
	// Nothing was saved yet, so there is nothing to ask.
	await button(page, 'Discard').tap();
	await title(page, 'Workout');
	await expect(link(page, 'New routine')).toBeVisible();

	await begin(page);
	await add(page, 'Barbell Squat');
	await button(page, 'Discard').tap();
	const question = page.getByRole('dialog', { name: 'Discard this routine?' });
	await expect(question).toContainText('What you’ve added to it will be gone.');
	await press(page, 'Keep going');
	await closed(page);
	await expect(headings(page)).toHaveText(['Barbell Squat']);
	await expect(button(page, 'Discard')).toBeFocused();
	await button(page, 'Discard').tap();
	await press(page, 'Yes, discard it');
	await title(page, 'Workout');
	await expect(mainBar(page)).toBeVisible();
	await expect(link(page, 'New routine')).toBeVisible();
	expect(await saved(page)).toEqual({ routines: [], waiting: 0 });
	await page.reload();
	await expect(link(page, 'New routine')).toBeVisible();
});

test('going back after saving or discarding never opens the finished flow', async ({ page }) => {
	for (const end of ['save', 'discard']) {
		await begin(page);
		await add(page, 'Barbell Squat');
		if (end === 'save') await button(page, 'Save routine').tap();
		else {
			await button(page, 'Discard').tap();
			await press(page, 'Yes, discard it');
		}
		await title(page, 'Workout');
		await page.goBack();
		await title(page, 'Workout');
		await expect(mainBar(page)).toBeVisible();
		await expect(page.getByText('This routine is no longer here.')).toHaveCount(0);
	}
	for (const where of ['/routines/draft', '/routines/draft/add']) {
		await page.goto(where);
		await title(page, 'Workout');
	}
	expect((await saved(page)).routines).toEqual(['Legs B']);
});

test('going back never opens the form of an exercise for a finished routine', async ({ page }) => {
	for (const end of ['save', 'discard']) {
		await begin(page);
		await link(page, 'Add exercise').tap();
		await page.getByRole('searchbox').fill('Sled zzz');
		await link(page, 'Create “Sled zzz”').tap();
		await title(page, 'New exercise');
		await link(page, 'Add exercise').tap();
		await page.getByRole('searchbox').fill('Barbell Squat');
		await main(page).getByRole('listitem').getByText('Barbell Squat', { exact: true }).tap();
		await expect(headings(page)).toHaveText(['Barbell Squat']);
		if (end === 'save') await button(page, 'Save routine').tap();
		else {
			await button(page, 'Discard').tap();
			await press(page, 'Yes, discard it');
		}
		await title(page, 'Workout');
		// Every step of the way back, up to where the flow began.
		for (let step = 0; step < 4; step++) {
			await page.goBack();
			await expect(page).toHaveURL('/workout');
			await title(page, 'Workout');
			await expect(mainBar(page)).toBeVisible();
		}
		await page.goto('about:blank');
	}
	await page.goto('/exercises/new?routine=draft');
	await title(page, 'Workout');
});

test('going back after leaving the name step does not open it again', async ({ page }) => {
	await page.goto('/settings');
	await page.getByRole('link', { name: 'Workout', exact: true }).tap();
	await link(page, 'New routine').tap();
	await button(page, 'Discard').tap();
	await title(page, 'Workout');
	await page.goBack();
	await title(page, 'Workout');
	await expect(mainBar(page)).toBeVisible();
});

test('a new routine that can not be read never shuts anyone in', async ({ page }) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await page.addInitScript(() => {
		const { get } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.get = function (key) {
			if (key === 'routineDraft' && !document.documentElement.dataset.repaired) {
				throw new DOMException('broken');
			}
			return get.call(this, key);
		};
	});
	for (const where of [
		'/routines/new',
		'/routines/draft',
		'/routines/draft/add',
		'/exercises/new?routine=draft',
	]) {
		await page.goto(where);
		await expect(main(page).getByRole('alert')).toHaveText('Couldn’t open this routine.');
		await expect(button(page, 'Try again')).toBeVisible();
		await link(page, 'Go to workout').tap();
		await title(page, 'Workout');
		await expect(mainBar(page)).toBeVisible();
	}
	await page.goto('/routines/draft');
	await expect(main(page).getByRole('alert')).toBeVisible();
	await page.evaluate(() => {
		document.documentElement.dataset.repaired = 'yes';
	});
	await button(page, 'Try again').tap();
	await expect(headings(page)).toHaveText(['Barbell Squat']);
});

test('a new routine can be discarded while the exercises are still loading', async ({ page }) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await neverAnswer(page);
	await page.reload();
	await expect(page.locator('[data-skeleton]')).toBeVisible();
	await button(page, 'Discard').tap();
	await press(page, 'Yes, discard it');
	await title(page, 'Workout');
	await expect(link(page, 'New routine')).toBeVisible();
});

test('a save that fails says so while the exercises are still loading', async ({ page }) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await limitWrites(page);
	await neverAnswer(page);
	await page.reload();
	await expect(page.locator('[data-skeleton]')).toBeVisible();
	await setFull(page, true);
	await button(page, 'Save routine').tap();
	await expect(main(page).getByRole('alert')).toContainText('Couldn’t save.');
	await setFull(page, false);
	await button(page, 'Save routine').tap();
	await expect(button(page, 'Start Legs B')).toBeVisible();
});

test('an unfinished routine takes the place of a new one, also next to other routines', async ({
	page,
}) => {
	await begin(page, 'Push A');
	await add(page, 'Plank', 'Push A');
	await button(page, 'Save routine').tap();
	await title(page, 'Workout');
	await expect(link(page, 'New routine')).toBeVisible();
	await still(page);
	const before = await link(page, 'New routine').boundingBox();
	await begin(page);
	await page.goto('/workout');
	await expect(button(page, 'Start Push A')).toBeVisible();
	await expect(link(page, 'New routine')).toHaveCount(0);
	await still(page);
	const after = await link(page, 'Continue making Legs B').boundingBox();
	expect(after?.x).toBe(before?.x);
	expect(after?.width).toBe(before?.width);
	await link(page, 'Continue making Legs B').tap();
	await title(page, 'Legs B');
});

test('the name of an unfinished routine takes one line, however long it is', async ({ page }) => {
	const long = 'Superior completo com foco em ombros e costas A';
	await page.setViewportSize({ width: 360, height: 740 });
	const height = async (called: string) => {
		const target = link(page, `Continue making ${called}`);
		await expect(target).toBeVisible();
		return (await target.boundingBox())?.height;
	};
	for (const others of [false, true]) {
		if (others) {
			await begin(page, 'Push A');
			await add(page, 'Plank', 'Push A');
			await button(page, 'Save routine').tap();
			await title(page, 'Workout');
		}
		const heights: (number | undefined)[] = [];
		for (const called of ['Legs B', long]) {
			await begin(page, called);
			await page.goto('/workout');
			await still(page);
			heights.push(await height(called));
			await link(page, `Continue making ${called}`).tap();
			await title(page, called);
			await button(page, 'Discard').tap();
			await press(page, 'Yes, discard it');
			await title(page, 'Workout');
		}
		expect(heights[1]).toBe(heights[0]);
	}
});

test('with a workout under way, "Routine saved." is not told after it ends', async ({ page }) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await page.goto('/workout');
	await button(page, 'Start workout').tap();
	await expect(link(page, 'Add exercise').or(button(page, 'Finish')).first()).toBeVisible();
	await page.goto('/routines/draft');
	await button(page, 'Save routine').tap();
	await button(page, 'Finish').tap();
	await press(page, 'Discard workout');
	await press(page, 'Yes, discard it');
	await expect(button(page, 'Start Legs B')).toBeVisible();
	await expect(page.getByText('Routine saved.')).toHaveCount(0);
});

test('a new routine can be renamed but not deleted, and removals can be undone', async ({
	page,
}) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await button(page, 'Routine options').tap();
	const field = page.getByRole('dialog').getByRole('textbox', { name: 'Name', exact: true });
	await expect(field).toHaveValue('Legs B');
	await expect(page.getByRole('dialog').getByText('Delete routine')).toHaveCount(0);
	await field.fill('Legs C');
	await press(page, 'Save');
	await closed(page);
	await title(page, 'Legs C');
	await button(page, 'Options for Barbell Squat').tap();
	await press(page, 'Remove exercise');
	await expect(headings(page)).toHaveCount(0);
	// The message is above the bar, not behind it.
	const undo = await button(page, 'Undo').boundingBox();
	const save = await button(page, 'Save routine').boundingBox();
	expect((undo?.y ?? 0) + (undo?.height ?? 0)).toBeLessThanOrEqual(save?.y ?? 0);
	await button(page, 'Undo').tap();
	await expect(headings(page)).toHaveText(['Barbell Squat']);
});

test('what can not be saved or discarded says so, and works again', async ({ page }) => {
	const failed = 'Couldn’t save. Nothing was lost: try again.';
	await limitWrites(page);
	await page.goto('/routines/new');
	await expect(name(page)).toBeFocused();
	await setFull(page, true);
	await name(page).fill('Legs B');
	await button(page, 'Continue').tap();
	await expect(main(page).getByRole('alert')).toHaveText(failed);
	await expect(name(page)).toHaveValue('Legs B');
	await setFull(page, false);
	await button(page, 'Continue').tap();
	await title(page, 'Legs B');
	await add(page, 'Barbell Squat');

	await setFull(page, true);
	await button(page, 'Save routine').tap();
	await expect(main(page).getByRole('alert')).toContainText(failed);
	await button(page, 'Discard').tap();
	await press(page, 'Yes, discard it');
	await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(failed);
	await press(page, 'Keep going');
	await closed(page);
	await expect(headings(page)).toHaveText(['Barbell Squat']);
	await setFull(page, false);
	await button(page, 'Save routine').tap();
	await expect(button(page, 'Start Legs B')).toBeVisible();
	expect((await saved(page)).routines).toEqual(['Legs B']);
});

test('a double tap on Save makes one routine', async ({ page }) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await button(page, 'Save routine').evaluate((element: HTMLElement) => {
		element.click();
		element.click();
	});
	await expect(button(page, 'Start Legs B')).toBeVisible();
	await expect(main(page).getByRole('alert')).toHaveCount(0);
	expect((await saved(page)).routines).toEqual(['Legs B']);
});

test('a routine that is there already keeps the main bar', async ({ page }) => {
	await begin(page);
	await add(page, 'Barbell Squat');
	await button(page, 'Save routine').tap();
	await link(page, 'Legs B').tap();
	await title(page, 'Legs B');
	await expect(mainBar(page)).toBeVisible();
	await expect(button(page, 'Save routine')).toHaveCount(0);
	await link(page, 'Add exercise').tap();
	await title(page, 'Add exercise');
	await expect(mainBar(page)).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`in ${locale}, ${colorScheme}`, () => {
			test.use({ locale, colorScheme, viewport: { width: 360, height: 740 } });

			test('making a routine fits a small phone and is accessible', async ({ page }) => {
				const [go, discard] =
					locale === 'pt-BR' ? ['Continuar', 'Descartar'] : ['Continue', 'Discard'];
				const check = async (where: string) => {
					const { violations } = await scan(page);
					expect(violations.map(({ id, nodes }) => `${where} ${id}: ${nodes[0]?.html}`)).toEqual(
						[],
					);
					const overflow = await page.evaluate(
						() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
					);
					expect(overflow, where).toBe(0);
					for (const target of await page.locator('a, button, input').all()) {
						const box = await target.boundingBox();
						if (!box) continue; // In a closed sheet.
						const html = await target.evaluate((element) => element.outerHTML);
						expect(box.height, html).toBeGreaterThanOrEqual(44);
						expect(box.width, html).toBeGreaterThanOrEqual(44);
						expect(box.x + box.width, html).toBeLessThanOrEqual(360);
						const cut = await target.evaluate(
							(element) => element.scrollWidth > element.clientWidth + 1,
						);
						expect(cut, html).toBe(false);
					}
				};
				await page.goto('/routines/new');
				await expect(page.getByRole('textbox')).toBeFocused();
				await check('name');
				const long = 'Superior completo com foco em ombros e costas A';
				await page.getByRole('textbox').fill(long);
				await button(page, go).tap();
				await title(page, long);
				await expect(button(page, discard)).toBeVisible();
				await check('empty');
				await page.goto('/routines/draft/add');
				await main(page).getByRole('listitem').first().getByRole('button').tap();
				await expect(headings(page)).toHaveCount(1);
				await check('one exercise');
				await button(page, discard).tap();
				await expect(page.getByRole('dialog')).toBeVisible();
				// Not "keep training": no workout is under way.
				await expect(
					page.getByRole('dialog').getByRole('button', {
						...{ name: locale === 'pt-BR' ? 'Continuar montando' : 'Keep going', exact: true },
					}),
				).toBeVisible();
				await check('question');
				await page.keyboard.press('Escape');
				await closed(page);
				await page.goto('/workout');
				await expect(main(page).locator('a[href="/routines/draft"]')).toBeVisible();
				await check('start');
			});
		});
	}
}
