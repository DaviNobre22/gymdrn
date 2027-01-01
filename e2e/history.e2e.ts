import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import type { Kind } from '../src/lib/db/types';
import { scan } from './support/accessibility';
import { addDatabase, seedFiveYears } from './support/database';
import { messages } from './support/messages';
import { still } from './support/motion';

declare global {
	interface Window {
		release?: () => void;
		/** How many rows of sets the page has read. */
		setsRead: number;
		shownAt?: number;
	}
}

const OPEN_MS = 1000;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer
const NBSP = /\u00a0/g;

type Past = {
	id: string;
	name?: string;
	/** Of November 2026, at midday. 0 is still open, today. */
	day: number;
	sets: [exerciseId: string, kind: Kind, first: number, reps?: number][];
};

async function addPast(page: Page, all: Past[]) {
	if (page.url() === 'about:blank') await page.goto('/settings');
	await addDatabase(page);
	const rows = all.map(({ id, name = '', day, sets }) => {
		const end = day ? new Date(2026, 10, day, 12).getTime() : Date.now();
		return {
			workout: {
				...{ id, name, startedAt: end - 65 * 60_000, finishedAt: day ? end : 0 },
				exerciseIds: [...new Set(sets.map(([exerciseId]) => exerciseId))],
			},
			sets: sets.map(([exerciseId, kind, first, reps], index) => ({
				...{ id: `${id}-${index}`, workoutId: id, exerciseId, kind },
				order: sets.slice(0, index).filter(([other]) => other === exerciseId).length,
				weight: kind === 'weight' ? first : null,
				reps: kind === 'weight' ? (reps ?? 1) : kind === 'reps' ? first : null,
				seconds: kind === 'time' ? first : null,
				doneAt: end - 60 * 60_000 + index * 60_000,
			})),
		};
	});
	await page.evaluate(async (list) => {
		const db = await gymdrnDatabase.openDatabase();
		await db.save({ workouts: list.map((w) => w.workout), sets: list.flatMap((w) => w.sets) });
		db.close();
	}, rows);
}

const HISTORY: Past[] = [
	{ id: 'old', day: 2, sets: [['Barbell_Squat', 'weight', 90, 5]] },
	{
		...{ id: 'legs', name: 'Legs', day: 9 },
		sets: [
			['Barbell_Squat', 'weight', 82.5, 8],
			['Barbell_Squat', 'weight', 100, 6],
			['Pullups', 'reps', 12],
			['Plank', 'time', 90],
		],
	},
];

const main = (page: Page) => page.getByRole('main');
const title = (page: Page, name: string) =>
	expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const rows = (page: Page) => main(page).getByRole('listitem').getByRole('link');
const edit = (page: Page, number: number, text: string) =>
	page.getByRole('button', { name: `Edit set ${number}: ${text}`, exact: true });
const path = (page: Page) => new URL(page.url()).pathname;
const field = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('textbox', { name, exact: true });
const press = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
const closed = (page: Page) => expect(page.locator('dialog:visible')).toHaveCount(0);

/** Another window keeps the database busy until it is told to let go: reads and writes wait. */
async function holdDatabase(context: BrowserContext) {
	const other = await context.newPage();
	await other.goto('/settings');
	await other.evaluate(
		() =>
			new Promise<void>((started) => {
				const opening = indexedDB.open('gymdrn');
				opening.onsuccess = () => {
					const db = opening.result;
					const store = db.transaction(['sets', 'workouts'], 'readwrite').objectStore('sets');
					let held = true;
					window.release = () => {
						held = false;
					};
					const wait = () => {
						if (held) store.count().onsuccess = wait;
						else db.close();
					};
					wait();
					started();
				};
			}),
	);
	return async () => {
		await other.evaluate(() => window.release?.());
		await other.close();
	};
}

/** Until `repaired`, the database can't be opened. */
async function breakDatabase(page: Page) {
	await page.addInitScript(() => {
		const { open } = IDBFactory.prototype;
		IDBFactory.prototype.open = function (...args) {
			if (!document.documentElement.dataset.repaired) throw new DOMException('broken');
			return open.apply(this, args);
		};
	});
}

/** Writes of sets are aborted while `data-full` is on the page. */
async function limitWrites(page: Page) {
	await page.addInitScript(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (...args) {
			const request = put.apply(this, args);
			if (document.documentElement.dataset.full) {
				request.addEventListener('success', () => this.transaction.abort());
			}
			return request;
		};
	});
}
const setFull = (page: Page, full: boolean) =>
	page.evaluate((on) => {
		if (on) document.documentElement.dataset.full = 'yes';
		else delete document.documentElement.dataset.full;
	}, full);

test('past workouts are listed, the newest first, and open', async ({ page }) => {
	await addPast(page, [...HISTORY, { id: 'now', day: 0, sets: [['Pullups', 'reps', 5]] }]);
	await page.goto('/history');
	await title(page, 'History');
	await expect(rows(page)).toHaveCount(2);
	await expect(rows(page).nth(0)).toContainText('Legs');
	await expect(rows(page).nth(0)).toContainText('Nov 9, 2026 · 1 h 5 min · 3 exercises');
	await expect(rows(page).nth(1)).toContainText('Workout');
	await expect(rows(page).nth(1)).toContainText('1 exercise');
	await rows(page).nth(0).tap();
	await title(page, 'Legs');
	expect(path(page)).toBe('/history/legs');
	await expect(page.getByRole('navigation').locator('[aria-current="page"]')).toHaveText('Workout');
	await expect(main(page)).toContainText('Nov 9, 2026 · 1 h 5 min');
	await expect(main(page).getByRole('heading', { level: 2 })).toHaveText([
		'Barbell Squat',
		'Pullups',
		'Plank',
	]);
	await expect(edit(page, 2, '100 kg × 6')).toBeVisible();
	await expect(region(page, 'Pullups').getByRole('button')).toContainText('12 reps');
	await expect(region(page, 'Plank').getByRole('button')).toHaveText(/1:30/);
	await main(page).getByRole('link', { name: 'History' }).tap();
	await title(page, 'History');
});

for (const [locale, history, workout] of [
	['en-US', 'History', 'Workout'],
	['pt-BR', 'Histórico', 'Treino'],
] as const) {
	test.describe(`the History button, ${locale}`, () => {
		test.use({ locale, viewport: { width: 320, height: 640 } });

		test('is on Workout with no workout open, and moves nothing', async ({ page, browser }) => {
			const button = (on: Page) => main(on).getByRole('link', { name: history, exact: true });
			const layout = async (on: Page) => {
				const heading = await on.getByRole('heading', { level: 1 }).boundingBox();
				const header = await on.locator('main > header').boundingBox();
				return { heading, header };
			};
			const open = async (prepare?: (on: Page) => Promise<unknown>) => {
				const context = await browser.newContext({
					...{ locale, baseURL: test.info().project.use.baseURL, reducedMotion: 'reduce' },
					viewport: { width: 320, height: 640 },
				});
				const on = await context.newPage();
				await prepare?.(on);
				await on.goto('/workout');
				return on;
			};

			await page.goto('/workout');
			await expect(button(page)).toBeVisible();
			await still(page);
			const empty = await layout(page);
			const box = await button(page).boundingBox();
			expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(48);
			expect((box?.x ?? 0) + (box?.width ?? 0), 'in the corner').toBe(320 - 16);

			const broken = await open(breakDatabase);
			await expect(main(broken).getByRole('alert')).toBeVisible();
			await expect(button(broken)).toBeVisible();
			expect(await layout(broken)).toEqual(empty);

			// Until it is known whether a workout is open, whose buttons have the same place.
			const loading = await open((on) =>
				on.addInitScript(() => {
					// Never answers.
					const { open } = IDBFactory.prototype;
					IDBFactory.prototype.open = function () {
						const request = open.call(this, 'never');
						for (const type of ['upgradeneeded', 'success']) {
							request.addEventListener(type, (event) => event.stopImmediatePropagation());
						}
						return request;
					};
				}),
			);
			await expect(loading.locator('[data-skeleton]')).toBeVisible();
			await expect(button(loading)).toHaveCount(0);
			expect(await layout(loading)).toEqual(empty);

			await button(page).tap();
			await title(page, history);
			await main(page).getByRole('link', { name: workout, exact: true }).tap();
			await title(page, workout);
			await addPast(page, [{ id: 'now', day: 0, sets: [['Pullups', 'reps', 5]] }]);
			await page.reload();
			await expect(main(page).getByRole('region').first()).toBeVisible();
			await expect(button(page)).toHaveCount(0);
		});
	});
}

test('coming back keeps the place in the list', async ({ page }) => {
	await page.goto('/settings');
	await seedFiveYears(page);
	for (const way of ['link', 'browser'] as const) {
		await page.goto('/workout');
		await main(page).getByRole('link', { name: 'History' }).tap();
		await expect(rows(page).first()).toBeVisible();
		// Only the rows near the screen are in the page.
		expect(await rows(page).count()).toBeLessThan(60);
		await page.evaluate(() => scrollTo(0, 20_000));
		await expect.poll(() => rows(page).first().getAttribute('href')).toBeTruthy();
		await page.waitForTimeout(200);
		const before = await page.evaluate(() => scrollY);
		expect(before).toBe(20_000);
		const target = rows(page).nth(15);
		await target.tap();
		await expect(main(page).getByRole('heading', { level: 2 }).first()).toBeVisible();
		if (way === 'browser') await page.goBack();
		else await main(page).getByRole('link', { name: 'History' }).tap();
		await expect(rows(page).first()).toBeVisible();
		await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
	}
});

test('a wrong number can be corrected, and the record follows', async ({ page }) => {
	await addPast(page, HISTORY);
	await page.goto('/history/legs');
	await edit(page, 2, '100 kg × 6').tap();
	await expect(page.getByRole('dialog', { name: 'Set 2 · Barbell Squat' })).toBeVisible();
	await expect(field(page, 'Weight (kg)')).toHaveValue('100');
	await expect(field(page, 'Weight (kg)')).toHaveAttribute('inputmode', 'decimal');
	// Nothing is saved without its numbers.
	await field(page, 'Reps').fill('');
	await press(page, 'Save');
	await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
		'Fill in the numbers to save.',
	);
	await expect(field(page, 'Reps')).toBeFocused();
	await field(page, 'Reps').fill('5');
	await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
	await field(page, 'Weight (kg)').fill('80,5');
	await press(page, 'Save');
	await closed(page);
	await expect(edit(page, 2, '80.5 kg × 5')).toBeFocused();

	await region(page, 'Barbell Squat').getByRole('link', { name: 'Barbell Squat' }).tap();
	await title(page, 'Barbell Squat');
	const records = region(page, 'Records').getByRole('link');
	await expect(records).toHaveCount(2);
	await expect(records.nth(0)).toContainText('90 kg × 5');
	await expect(records.nth(0)).toContainText('Heaviest weight · Nov 2, 2026');
	await expect(records.nth(1)).toContainText('105 kg');
	await expect(records.nth(1)).toContainText('Estimated 1RM');
	await records.nth(0).tap();
	await expect(edit(page, 1, '90 kg × 5')).toBeVisible();
	await page.goBack();
	await title(page, 'Barbell Squat');
	await main(page).getByRole('link', { name: 'Legs', exact: true }).tap();
	await title(page, 'Legs');
	expect(path(page)).toBe('/history/legs');
});

test('a time and a number of reps can be corrected', async ({ page }) => {
	await addPast(page, HISTORY);
	await page.goto('/history/legs');
	await edit(page, 1, '1:30').tap();
	await expect(field(page, 'Minutes')).toHaveValue('1');
	await expect(field(page, 'Seconds')).toHaveValue('30');
	await field(page, 'Minutes').fill('2');
	await field(page, 'Seconds').fill('');
	await press(page, 'Save');
	await closed(page);
	await expect(edit(page, 1, '2:00')).toBeVisible();
	await edit(page, 1, '12 reps').tap();
	await field(page, 'Reps').fill('14');
	await page.keyboard.press('Enter');
	await closed(page);
	await expect(edit(page, 1, '14 reps')).toBeVisible();
	await page.reload();
	await expect(edit(page, 1, '2:00')).toBeVisible();
	await expect(edit(page, 1, '14 reps')).toBeVisible();
});

test('a set can be removed and brought back', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 600 });
	await addPast(page, HISTORY);
	await page.goto('/history/legs');
	await edit(page, 1, '12 reps').tap();
	await press(page, 'Remove set');
	await closed(page);
	await expect(region(page, 'Pullups')).toHaveCount(0);
	await expect(page.getByRole('status')).toHaveText('Set removed.');
	const undo = page.getByRole('button', { name: 'Undo' });
	await expect(undo).toBeFocused();
	await still(page);
	const hidden = await page.evaluate(() => {
		const toast = document.querySelector('main .message.open > *') as HTMLElement;
		const top = toast.getBoundingClientRect().top;
		return [...document.querySelectorAll<HTMLElement>('main button, main a')]
			.filter((element) => !toast.contains(element) && element.checkVisibility())
			.filter((element) => {
				scrollTo(0, 0);
				element.focus();
				return element.getBoundingClientRect().bottom > top;
			}).length;
	});
	expect(hidden).toBe(0);
	await undo.tap();
	await expect(edit(page, 1, '12 reps')).toBeVisible();
	await expect(undo).toHaveCount(0);
	await page.reload();
	await expect(main(page).getByRole('heading', { level: 2 })).toHaveText([
		'Barbell Squat',
		'Pullups',
		'Plank',
	]);
});

test('a workout can be renamed, and deleted only after asking', async ({ page }) => {
	await addPast(page, HISTORY);
	await page.goto('/history/legs');
	const options = page.getByRole('button', { name: 'Workout options' });
	await options.tap();
	await field(page, 'Name').fill('  Leg day ');
	await press(page, 'Save');
	await closed(page);
	await title(page, 'Leg day');
	await options.tap();
	await press(page, 'Delete workout');
	await expect(page.getByRole('dialog', { name: 'Delete this workout?' })).toBeVisible();
	await press(page, 'Keep it');
	await closed(page);
	await options.tap();
	await press(page, 'Delete workout');
	await press(page, 'Yes, delete it');
	await title(page, 'History');
	await expect(page.getByRole('status')).toHaveText('Workout deleted.');
	await expect(rows(page)).toHaveCount(1);
	await page.goto('/history/legs');
	await expect(page.getByText('This workout is no longer here.')).toBeVisible();
	await page.getByRole('link', { name: 'Go to history' }).tap();
	await title(page, 'History');
	await expect(messages(page)).toHaveCount(0);
	// Its sets left the progress too.
	await page.goto('/exercises/Barbell_Squat/progress');
	await expect(region(page, 'Records').getByRole('link').first()).toContainText('90 kg × 5');
	await expect(region(page, 'Workouts').getByRole('link')).toHaveCount(1);
});

test('while saving the sheet stays and can not be pressed twice', async ({ page, context }) => {
	await addPast(page, HISTORY);
	await page.goto('/history/legs');
	await edit(page, 1, '82.5 kg × 8').tap();
	await field(page, 'Reps').fill('9');
	const release = await holdDatabase(context);
	await page.bringToFront();
	await press(page, 'Save');
	await expect(page.getByRole('dialog').getByRole('button', { name: 'Save' })).toBeDisabled();
	await expect(field(page, 'Reps')).toHaveAttribute('readonly');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(400);
	await expect(page.getByRole('dialog')).toBeVisible();
	// Not shown as saved before it is.
	await expect(main(page)).not.toContainText('82.5 kg × 9');
	await release();
	await closed(page);
	await expect(edit(page, 1, '82.5 kg × 9')).toBeVisible();
});

test('a change that could not be saved says so, keeps what was typed, and works again', async ({
	page,
}) => {
	await addPast(page, HISTORY);
	await limitWrites(page);
	await page.goto('/history/legs');
	await setFull(page, true);
	const problem = page.getByRole('dialog').getByRole('alert');
	const text = 'Couldn’t save. Nothing was lost: try again.';
	await edit(page, 1, '82.5 kg × 8').tap();
	await field(page, 'Weight (kg)').fill('85');
	await press(page, 'Save');
	await expect(problem).toHaveText(text);
	await expect(field(page, 'Weight (kg)')).toHaveValue('85');
	await setFull(page, false);
	await press(page, 'Save');
	await closed(page);
	await expect(edit(page, 1, '85 kg × 8')).toBeVisible();

	await edit(page, 2, '100 kg × 6').tap();
	await press(page, 'Remove set');
	const undo = page.getByRole('button', { name: 'Undo' });
	await expect(undo).toBeFocused();
	await setFull(page, true);
	await undo.tap();
	await expect(main(page).getByRole('alert')).toHaveText('Couldn’t undo.');
	// Longer than Undo is normally offered: what the message offers must stay true.
	await page.waitForTimeout(8500);
	await setFull(page, false);
	await page.getByRole('button', { name: 'Try again' }).tap();
	await expect(edit(page, 2, '100 kg × 6')).toBeVisible();
	await expect(main(page).getByRole('alert')).toHaveCount(0);
});

test('a workout changed in another window is shown as it is now', async ({ page, context }) => {
	await addPast(page, HISTORY);
	await page.goto('/history/legs');
	await expect(edit(page, 1, '82.5 kg × 8')).toBeVisible();
	const other = await context.newPage();
	await other.goto('/history/legs');
	await edit(other, 1, '82.5 kg × 8').tap();
	await field(other, 'Reps').fill('10');
	await press(other, 'Save');
	await expect(edit(other, 1, '82.5 kg × 10')).toBeVisible();
	await page.bringToFront();
	await edit(page, 1, '82.5 kg × 8').tap();
	await field(page, 'Reps').fill('1');
	await press(page, 'Save');
	await closed(page);
	await expect(main(page).getByRole('alert')).toContainText('changed in another window');
	await expect(edit(page, 1, '82.5 kg × 10')).toBeVisible();
});

test('the chart can be read with a screen reader, the keyboard and a finger', async ({ page }) => {
	await addPast(page, [
		...HISTORY,
		{ id: 'last', day: 23, sets: [['Barbell_Squat', 'weight', 95, 5]] },
	]);
	await page.goto('/exercises/Barbell_Squat');
	await main(page).getByRole('link', { name: 'Progress and records' }).tap();
	await title(page, 'Barbell Squat');
	const chart = region(page, 'Progress');
	const point = chart.getByRole('slider', { name: 'Heaviest weight per workout' });
	const value = async () => (await point.getAttribute('aria-valuetext'))?.replace(NBSP, ' ');
	expect(await value()).toBe('95 kg × 5, Nov 23, 2026');
	await expect(chart).toContainText('95 kg × 5');
	await expect(chart).toContainText('Nov 23, 2026');
	expect(await chart.locator('svg').getAttribute('aria-hidden')).toBe('true');
	await point.focus();
	await page.keyboard.press('ArrowLeft');
	expect(await value()).toBe('100 kg × 6, Nov 9, 2026');
	await expect(chart).toContainText('100 kg × 6');
	await page.keyboard.press('Home');
	expect(await value()).toBe('90 kg × 5, Nov 2, 2026');

	const box = await chart.locator('[data-chart]').boundingBox();
	if (!box) throw new Error('no chart');
	await page.touchscreen.tap(box.x + box.width - 4, box.y + box.height / 2);
	expect(await value()).toBe('95 kg × 5, Nov 23, 2026');
	await page.touchscreen.tap(box.x + 4, box.y + box.height / 2);
	expect(await value()).toBe('90 kg × 5, Nov 2, 2026');
	const [left, right, middle] = [box.x + 46, box.x + box.width - 12, box.y + box.height / 2];
	await page.mouse.move(right, middle);
	expect(await value()).toBe('95 kg × 5, Nov 23, 2026');
	await page.mouse.down();
	await page.mouse.move(left + (right - left) / 3, middle, { steps: 5 });
	expect(await value()).toBe('100 kg × 6, Nov 9, 2026');
	await page.mouse.up();
	await page.mouse.move(left, middle);
	expect(await value()).toBe('90 kg × 5, Nov 2, 2026');
	// A finger that scrolls the page is not caught by the chart.
	expect(await chart.locator('[data-chart]').evaluate((e) => getComputedStyle(e).touchAction)).toBe(
		'pan-y',
	);

	const all = region(page, 'Workouts').getByRole('link');
	await expect(all).toHaveCount(3);
	await expect(all.nth(0)).toContainText('95 kg × 5');
	await all.nth(1).tap();
	await title(page, 'Legs');
});

test('one workout, equal workouts and the one under way are drawn too', async ({ page }) => {
	const squat = (id: string, day: number): Past => ({
		...{ id, day },
		sets: [['Barbell_Squat', 'weight', 80, 5]],
	});
	const drawing = () => region(page, 'Progress').locator('svg').innerHTML();
	await addPast(page, [squat('one', 2)]);
	await page.goto('/exercises/Barbell_Squat/progress');
	await expect(region(page, 'Progress').getByRole('slider')).toBeAttached();
	expect(await drawing()).not.toMatch(/NaN|Infinity/);
	await expect(region(page, 'Progress')).toContainText('80 kg × 5');
	await addPast(page, [squat('two', 9), squat('now', 0)]);
	await page.reload();
	await expect(region(page, 'Workouts').getByRole('link')).toHaveCount(3);
	expect(await drawing()).not.toMatch(/NaN|Infinity/);
	// The first one keeps the record, and the one under way opens the workout screen.
	await expect(region(page, 'Records').getByRole('link').first()).toHaveAttribute(
		'href',
		/\/history\/one$/,
	);
	await region(page, 'Workouts').getByRole('link').first().tap();
	await title(page, 'Workout');
	expect(path(page)).toBe('/workout');
});

test.describe('when there is nothing, or it can not be read', () => {
	const screens = [
		['/history', 'Finished workouts will show up here.', 'Couldn’t open your history.'],
		['/history/legs', 'This workout is no longer here.', 'Couldn’t open this workout.'],
		[
			'/exercises/Barbell_Squat/progress',
			'Finish a set of this exercise to see your progress here.',
			'Couldn’t open your progress.',
		],
	] as const;
	for (const [address, empty, failed] of screens) {
		test(`${address} says so`, async ({ page }) => {
			await page.goto(address);
			await expect(page.getByText(empty)).toBeVisible();
			await expect(page.locator('[data-skeleton]')).toHaveCount(0);
		});

		test(`${address} waits with its shape, then shows it`, async ({ page, context }) => {
			await addPast(page, HISTORY);
			const release = await holdDatabase(context);
			await page.bringToFront();
			await page.goto(address);
			await expect(page.locator('[data-skeleton]').first()).toBeVisible();
			await expect(page.getByText(empty)).toHaveCount(0);
			await release();
			await expect(
				main(page)
					.getByText(/100\skg\s×\s6|Legs/)
					.first(),
			).toBeVisible();
			await expect(page.locator('[data-skeleton]')).toHaveCount(0);
		});

		// The exercise itself also comes from the database, so its screen fails as a whole before that.
		if (address.startsWith('/exercises')) {
			test(`${address} can be tried again`, async ({ page }) => {
				await addPast(page, HISTORY);
				await page.addInitScript(() => {
					const { getAll } = IDBIndex.prototype;
					IDBIndex.prototype.getAll = function (...args) {
						if (this.name === 'byExercise' && !document.documentElement.dataset.repaired) {
							throw new DOMException('broken');
						}
						return getAll.apply(this, args);
					};
				});
				await page.goto(address);
				await expect(page.getByText(failed)).toBeVisible();
				await page.evaluate(() => {
					document.documentElement.dataset.repaired = 'yes';
				});
				await page.getByRole('button', { name: 'Try again' }).tap();
				await expect(region(page, 'Records')).toBeVisible();
			});
		} else {
			test(`${address} can be tried again`, async ({ page }) => {
				await addPast(page, HISTORY);
				await breakDatabase(page);
				await page.goto(address);
				await expect(page.getByText(failed)).toBeVisible();
				await page.evaluate(() => {
					document.documentElement.dataset.repaired = 'yes';
				});
				await page.getByRole('button', { name: 'Try again' }).tap();
				await expect(main(page).getByText('Legs').first()).toBeVisible();
			});
		}
	}
});

test.describe('in Portuguese', () => {
	test.use({ locale: 'pt-BR' });

	test('names, dates and numbers follow the language', async ({ page }) => {
		await addPast(page, HISTORY);
		await page.goto('/history');
		await expect(rows(page).first()).toContainText('9 nov. 2026 · 1 h 5 min · 3 exercícios');
		await page.goto('/history/legs');
		await expect(
			page.getByRole('button', { name: 'Editar série 1: 82,5 kg × 8', exact: true }),
		).toBeVisible();
		await page.goto('/exercises/Barbell_Squat/progress');
		await expect(region(page, 'Recordes')).toContainText('Maior carga · 9 nov. 2026');
		await expect(region(page, 'Recordes')).toContainText('1RM estimada');
		await expect(region(page, 'Progresso').getByRole('slider')).toHaveAccessibleName(
			'Maior carga por treino',
		);
	});
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`${colorScheme}, ${locale}`, () => {
			test.use({ locale, colorScheme, viewport: { width: 360, height: 740 } });

			test('the history screens fit a small phone and are accessible', async ({ page }) => {
				test.setTimeout(60_000);
				const long = 'Pneumoultramicroscopicossilicovulcanoconiótico'.repeat(2);
				const past = HISTORY.map((item) => (item.id === 'legs' ? { ...item, name: long } : item));
				await addPast(page, past);
				const check = async (where: string) => {
					const { violations } = await scan(page);
					expect(violations.map(({ id, nodes }) => `${where} ${id}: ${nodes[0]?.html}`)).toEqual(
						[],
					);
					const wide = await page.evaluate(
						() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
					);
					expect(wide, where).toBe(0);
					for (const target of await main(page).locator('a, button, input[type="text"]').all()) {
						const box = await target.boundingBox();
						if (!box) continue; // In a closed sheet.
						expect(box.height, await target.evaluate((e) => e.outerHTML)).toBeGreaterThanOrEqual(
							44,
						);
					}
				};
				await page.goto('/history');
				await expect(rows(page)).toHaveCount(2);
				await check('list');
				await page.goto('/history/legs');
				const row = main(page).getByRole('button', { name: /: 100 kg × 6$/ });
				await expect(row).toBeVisible();
				await check('workout');
				await row.tap();
				await expect(page.getByRole('dialog')).toBeVisible();
				await page.waitForTimeout(400);
				await check('set');
				await page.goto('/history/legs');
				await main(page)
					.getByRole('button', { name: /^(Workout options|Opções do treino)$/ })
					.tap();
				await page.waitForTimeout(400);
				await check('options');
				await page.getByRole('dialog').getByRole('button').last().tap();
				await check('delete');
				await page.goto('/history/nothing');
				await expect(main(page).getByRole('link')).toHaveCount(2);
				await check('missing');
				await page.goto('/exercises/Crunches/progress');
				await expect(main(page).getByText(/Finish a set|Conclua uma série/)).toBeVisible();
				await check('empty');
				await page.goto('/exercises/Barbell_Squat/progress');
				await expect(page.getByRole('slider')).toBeAttached();
				await check('progress');
				await breakDatabase(page);
				await page.goto('/history');
				await expect(main(page).getByRole('button')).toBeVisible();
				await check('failed');
			});
		});
	}
}

test('every history screen opens in under 1 second on a slow CPU with 5 years of workouts, reading only its own sets', async ({
	page,
	context,
}) => {
	test.setTimeout(120_000);
	await page.addInitScript(() => {
		window.setsRead = 0;
		const count = (source: IDBIndex | IDBObjectStore, request: IDBRequest) => {
			const store = source instanceof IDBIndex ? source.objectStore : source;
			if (store.name !== 'sets') return;
			request.addEventListener('success', () => {
				const { result } = request;
				window.setsRead += Array.isArray(result) ? result.length : result ? 1 : 0;
			});
		};
		for (const { prototype } of [IDBIndex, IDBObjectStore]) {
			for (const method of ['get', 'getAll', 'openCursor'] as const) {
				const original = prototype[method] as (...args: unknown[]) => IDBRequest;
				Object.defineProperty(prototype, method, {
					value(this: IDBIndex | IDBObjectStore, ...args: unknown[]) {
						const request = original.apply(this, args);
						count(this, request);
						return request;
					},
				});
			}
		}
		// Everything there and painted: the rows, and for progress the chart as well.
		const check = () => {
			const progress = location.pathname.endsWith('/progress');
			const single = /^\/history\/./.test(location.pathname);
			const there = progress
				? document.querySelector('[data-chart] svg path') && document.querySelector('main li a')
				: document.querySelector(single ? 'main section button' : 'main li a');
			if (!there) return;
			observer.disconnect();
			requestAnimationFrame(() => {
				const { port1, port2 } = new MessageChannel();
				port1.onmessage = () => {
					window.shownAt = performance.now();
				};
				port2.postMessage(null);
			});
		};
		const observer = new MutationObserver(check);
		observer.observe(document, { childList: true, subtree: true });
	});
	await page.goto('/workout');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await seedFiveYears(page);
	await page.goto('/history');
	const workout = await rows(page).first().getAttribute('href');
	const cdp = await context.newCDPSession(page);
	await context.setOffline(true);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
	for (const [address, least, most] of [
		['/history', 0, 0],
		[workout ?? '', 25, 25],
		['/exercises/Barbell_Squat/progress', 860, 880],
	] as const) {
		// Best of three: a busy machine only ever makes a run slower.
		const times: number[] = [];
		for (let run = 0; run < 3; run++) {
			await page.goto(address);
			await page.waitForFunction(() => window.shownAt !== undefined);
			times.push(await page.evaluate(() => window.shownAt ?? Number.POSITIVE_INFINITY));
			const read = await page.evaluate(() => window.setsRead);
			expect(read, address).toBeGreaterThanOrEqual(least);
			expect(read, address).toBeLessThanOrEqual(most);
		}
		console.log(`${address}: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`);
		expect(Math.min(...times), address).toBeLessThan(OPEN_MS);
	}
});

test('no fact line of a row is cut or wraps on a small phone, in either language', async ({
	browser,
	baseURL,
}) => {
	for (const locale of ['en-US', 'pt-BR']) {
		const context = await browser.newContext({
			...{ baseURL, locale, viewport: { width: 360, height: 740 } },
		});
		const page = await context.newPage();
		// The longest that is usual: a two-digit day, over an hour and several exercises.
		const past = HISTORY.map((item) => ({ ...item, day: item.day + 10 }));
		await addPast(page, past);
		for (const address of [
			'/history',
			'/exercises/Barbell_Squat/progress',
			'/exercises/Pullups/progress',
		]) {
			await page.goto(address);
			await expect(rows(page).first()).toBeVisible();
			await page.evaluate(() => document.fonts.ready);
			const bad = await rows(page).evaluateAll((links) =>
				links
					.flatMap((link) => [...link.querySelectorAll<HTMLElement>('span.text-ink-2')])
					.filter((line) => line.scrollWidth > line.clientWidth || line.offsetHeight > 20)
					.map((line) => line.textContent),
			);
			expect(bad, `${locale} ${address}`).toEqual([]);
		}
		await context.close();
	}
});

test('the message after deleting is on screen also when the list is scrolled', async ({ page }) => {
	await page.goto('/settings');
	await seedFiveYears(page);
	await page.goto('/history');
	await expect(rows(page).first()).toBeVisible();
	await page.evaluate(() => scrollTo(0, 1500));
	await page.waitForTimeout(200);
	await rows(page).nth(15).tap();
	await page.getByRole('button', { name: 'Workout options' }).tap();
	await press(page, 'Delete workout');
	await press(page, 'Yes, delete it');
	await title(page, 'History');
	await expect.poll(() => page.evaluate(() => scrollY)).toBe(1500);
	await expect(page.getByRole('status')).toHaveText('Workout deleted.');
	await expect(messages(page)).toBeInViewport({ ratio: 1 });
});
