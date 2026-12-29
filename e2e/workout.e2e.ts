import { expect, type Locator, type Page, test } from '@playwright/test';
import type { Workout, WorkoutSet } from '../src/lib/db/types';
import { scan } from './support/accessibility';
import { addDatabase, openPhone, seedFiveYears } from './support/database';
import { still } from './support/motion';

declare global {
	interface Window {
		/** What happens to writes of sets: kept waiting, or aborted after they were accepted. */
		writes?: 'hold' | 'abort';
		marked: Promise<number>;
	}
}

const DONE_MS = 100;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer
const KB = 1000;

const exercise = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const set = (page: Page, name: string, number: number) =>
	exercise(page, name).getByRole('group', { name: `Set ${number}`, exact: true });
const sets = (page: Page, name: string) =>
	exercise(page, name).getByRole('group', { name: /^Set \d+$/ });
const field = (row: Locator, name: string) => row.getByRole('textbox', { name, exact: true });
const done = (row: Locator) => row.getByRole('button', { name: 'Done', exact: true });
const names = (page: Page) => page.getByRole('main').getByRole('heading', { level: 2 });

/** During a workout the other tabs are behind the menu: the Dock has the place of the tab bar. */
async function leaveTo(page: Page, name: string) {
	await page.getByRole('button', { name: 'Go to another screen' }).tap();
	await page.getByRole('dialog', { name: 'Go to' }).getByRole('link', { name, exact: true }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}

async function start(page: Page) {
	await page.goto('/');
	await page.getByRole('button', { name: 'Start workout' }).tap();
	await expect(page.getByRole('link', { name: 'Add exercise' })).toBeVisible();
}

async function add(page: Page, name: string) {
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill(name);
	await page.getByRole('main').getByRole('listitem').getByText(name, { exact: true }).tap();
	await expect(exercise(page, name)).toBeVisible();
	expect(new URL(page.url()).pathname).toBe('/');
}

/** What is on the phone, deleted records left out. */
async function saved(page: Page): Promise<{ workouts: Workout[]; sets: WorkoutSet[] }> {
	return page.evaluate(async () => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('gymdrn');
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const all = <T>(table: string) =>
			new Promise<T[]>((resolve) => {
				const request = db.transaction(table).objectStore(table).getAll();
				request.onsuccess = () => resolve(request.result);
			});
		const live = <T extends { deletedAt: number | null }>(rows: T[]) =>
			rows.filter((row) => row.deletedAt === null);
		const result = {
			workouts: live(await all<Workout>('workouts')),
			sets: live(await all<WorkoutSet>('sets')).sort((a, b) => a.order - b.order),
		};
		db.close();
		return result;
	});
}

/** Lets a test hold back, or abort, the writes of sets after the phone accepted them. */
async function controlWrites(page: Page) {
	await page.addInitScript(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (...args) {
			const request = put.apply(this, args);
			if (this.name === 'sets' && window.writes) {
				const wait = () => {
					if (window.writes === 'abort') this.transaction.abort();
					// Another request keeps the transaction from finishing.
					else if (window.writes === 'hold') this.count().onsuccess = wait;
				};
				request.addEventListener('success', wait);
			}
			return request;
		};
	});
}

/** Two finished workouts: the last one with 2 sets of squats, and an older, longer one. */
async function addHistory(page: Page) {
	await page.goto('/');
	await addDatabase(page);
	await page.evaluate(async () => {
		const { newId, openDatabase } = gymdrnDatabase;
		const db = await openDatabase();
		const day = 86_400_000;
		const now = Date.now();
		const make = (daysAgo: number, all: [string, 'weight' | 'reps' | 'time', number[]][]) => {
			const id = newId();
			const finishedAt = now - daysAgo * day;
			return {
				workout: {
					id,
					name: '',
					startedAt: finishedAt - 3_600_000,
					finishedAt,
					exerciseIds: [...new Set(all.map(([exerciseId]) => exerciseId))],
				},
				sets: all.map(([exerciseId, kind, [first = 0, reps = 0]], index) => ({
					id: newId(),
					workoutId: id,
					exerciseId,
					order: all.slice(0, index).filter(([other]) => other === exerciseId).length,
					kind,
					weight: kind === 'weight' ? first : null,
					reps: kind === 'weight' ? reps : kind === 'reps' ? first : null,
					seconds: kind === 'time' ? first : null,
					doneAt: finishedAt - 3_000_000 + index * 60_000,
				})),
			};
		};
		const all = [
			make(9, [
				['Barbell_Squat', 'weight', [70, 5]],
				['Barbell_Squat', 'weight', [70, 5]],
				['Barbell_Squat', 'weight', [70, 5]],
			]),
			make(2, [
				['Barbell_Squat', 'weight', [82.5, 8]],
				['Barbell_Squat', 'weight', [80, 6]],
				['Pullups', 'reps', [12]],
				['Plank', 'time', [90]],
			]),
		];
		await db.save({ workouts: all.map((w) => w.workout), sets: all.flatMap((w) => w.sets) });
		db.close();
	});
}

test('a whole workout with the three kinds of sets, with no signal', async ({ page, context }) => {
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);

	await start(page);
	await add(page, 'Barbell Squat');
	await expect(sets(page, 'Barbell Squat')).toHaveCount(1);
	const squat = set(page, 'Barbell Squat', 1);
	await field(squat, 'Weight (kg)').fill('82,5');
	await field(squat, 'Reps').fill('8');
	await done(squat).tap();
	await expect(done(squat)).toHaveAttribute('aria-pressed', 'true');

	await add(page, 'Pullups');
	await expect(field(set(page, 'Pullups', 1), 'Weight (kg)')).toHaveCount(0);
	await field(set(page, 'Pullups', 1), 'Reps').fill('12');
	await done(set(page, 'Pullups', 1)).tap();
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');

	await add(page, 'Plank');
	const plank = set(page, 'Plank', 1);
	await expect(field(plank, 'Reps')).toHaveCount(0);
	await field(plank, 'Minutes').fill('1');
	await field(plank, 'Seconds').fill('30');
	await done(plank).tap();
	await expect(done(plank)).toHaveAttribute('aria-pressed', 'true');

	// With no last time, a new set offers the numbers of the one above.
	await exercise(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	const second = set(page, 'Barbell Squat', 2);
	await expect(field(second, 'Weight (kg)')).toHaveAttribute('placeholder', '82.5');
	await field(second, 'Reps').fill('6');
	await done(second).tap();
	await expect(done(second)).toHaveAttribute('aria-pressed', 'true');

	// A done set can be corrected, and unmarked.
	await field(squat, 'Reps').fill('9');
	await done(plank).tap();
	await expect(done(plank)).toHaveAttribute('aria-pressed', 'false');
	await done(plank).tap();
	await expect(done(plank)).toHaveAttribute('aria-pressed', 'true');
	await exercise(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await expect(sets(page, 'Pullups')).toHaveCount(2);

	const before = Date.now();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	const dialog = page.getByRole('dialog', { name: 'Finish workout?' });
	await expect(dialog).toContainText('4 sets done.');
	await expect(dialog).toContainText('1 set not done will be removed.');
	await dialog.getByRole('button', { name: 'Keep going' }).tap();
	await expect(dialog).toBeHidden();
	await expect(sets(page, 'Pullups')).toHaveCount(2);
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await dialog.getByRole('textbox', { name: 'Name (optional)' }).fill('  Legs  ');
	await dialog.getByRole('button', { name: 'Finish workout' }).tap();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('Workout saved.');

	const phone = await saved(page);
	expect(phone.workouts).toHaveLength(1);
	expect(phone.workouts[0]).toMatchObject({
		name: 'Legs',
		exerciseIds: ['Barbell_Squat', 'Pullups', 'Plank'],
	});
	expect(phone.workouts[0]?.finishedAt).toBeGreaterThanOrEqual(before);
	const of = (id: string) =>
		phone.sets
			.filter(({ exerciseId }) => exerciseId === id)
			.map(({ kind, weight, reps, seconds }) => ({ kind, weight, reps, seconds }));
	expect(of('Barbell_Squat')).toEqual([
		{ kind: 'weight', weight: 82.5, reps: 9, seconds: null },
		{ kind: 'weight', weight: 82.5, reps: 6, seconds: null },
	]);
	expect(of('Pullups')).toEqual([{ kind: 'reps', weight: null, reps: 12, seconds: null }]);
	expect(of('Plank')).toEqual([{ kind: 'time', weight: null, reps: null, seconds: 90 }]);
	expect(phone.sets.every(({ doneAt }) => (doneAt ?? 0) > 0)).toBe(true);
});

test('each set shows last time’s numbers, and takes them when nothing was typed', async ({
	page,
}) => {
	await addHistory(page);
	await start(page);
	await add(page, 'Barbell Squat');
	await expect(sets(page, 'Barbell Squat')).toHaveCount(2);
	const [first, second] = [set(page, 'Barbell Squat', 1), set(page, 'Barbell Squat', 2)];
	await expect(first).toContainText('82.5 × 8');
	// What each number is can be seen, not only heard.
	await expect(exercise(page, 'Barbell Squat').getByText('kg', { exact: true })).toBeVisible();
	await expect(exercise(page, 'Barbell Squat').getByText('reps', { exact: true })).toBeVisible();
	await expect(second).toContainText('80 × 6');
	await expect(field(first, 'Weight (kg)')).toHaveValue('');
	await expect(field(first, 'Weight (kg)')).toHaveAttribute('placeholder', '82.5');
	await expect(field(second, 'Reps')).toHaveAttribute('placeholder', '6');

	await done(first).tap();
	await expect(done(first)).toHaveAttribute('aria-pressed', 'true');
	await expect(field(first, 'Weight (kg)')).toHaveValue('82.5');
	await field(second, 'Weight (kg)').fill('85');
	await done(second).tap();
	await expect(done(second)).toHaveAttribute('aria-pressed', 'true');
	// Past the end of last time, the last set of last time.
	await exercise(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	const third = set(page, 'Barbell Squat', 3);
	await expect(field(third, 'Weight (kg)')).toHaveAttribute('placeholder', '80');
	await done(third).tap();
	await expect(done(third)).toHaveAttribute('aria-pressed', 'true');

	await add(page, 'Pullups');
	await expect(set(page, 'Pullups', 1)).toContainText('12');
	await add(page, 'Plank');
	const plank = set(page, 'Plank', 1);
	await expect(plank).toContainText('1:30');
	await done(plank).tap();
	await expect(done(plank)).toHaveAttribute('aria-pressed', 'true');

	const phone = await saved(page);
	const open = phone.workouts.find(({ finishedAt }) => finishedAt === 0);
	const now = phone.sets.filter(({ workoutId }) => workoutId === open?.id);
	expect(
		now
			.filter(({ exerciseId }) => exerciseId === 'Barbell_Squat')
			.map(({ weight, reps }) => [weight, reps]),
	).toEqual([
		[82.5, 8],
		[85, 6],
		[80, 6],
	]);
	expect(now.find(({ exerciseId }) => exerciseId === 'Plank')?.seconds).toBe(90);
});

test('a set with nothing to take, or a wrong number, is not marked done', async ({ page }) => {
	await start(page);
	await add(page, 'Barbell Squat');
	const squat = set(page, 'Barbell Squat', 1);
	await field(squat, 'Weight (kg)').fill('80');
	await done(squat).tap();
	await expect(field(squat, 'Reps')).toBeFocused();
	await expect(squat.getByRole('alert')).toHaveText('Fill in the numbers first.');
	await expect(done(squat)).toHaveAttribute('aria-pressed', 'false');
	await field(squat, 'Reps').fill('8,5');
	await done(squat).tap();
	await expect(field(squat, 'Reps')).toBeFocused();
	await expect(done(squat)).toHaveAttribute('aria-pressed', 'false');
	expect((await saved(page)).sets).toMatchObject([{ doneAt: null }]);
	await field(squat, 'Reps').fill('8');
	await expect(squat.getByRole('alert')).toHaveCount(0);
	await done(squat).tap();
	await expect(done(squat)).toHaveAttribute('aria-pressed', 'true');
	// Emptying or breaking a field of a done set must not leave a done set without numbers.
	await field(squat, 'Reps').fill('');
	await field(squat, 'Weight (kg)').fill('x');
	await page.waitForTimeout(300);
	const [row] = (await saved(page)).sets;
	if (row?.doneAt !== null) expect(row).toMatchObject({ weight: 80, reps: 8 });
	expect(await done(squat).getAttribute('aria-pressed')).toBe(String(row?.doneAt !== null));
	// Leaving the field puts back what is saved, so the screen and the phone agree.
	await field(squat, 'Weight (kg)').blur();
	await expect(field(squat, 'Weight (kg)')).toHaveValue('80');
	await expect(field(squat, 'Reps')).toHaveValue('8');
});

test('a time is saved as the row shows it, also with one half typed', async ({ page }) => {
	await addHistory(page);
	await start(page);
	await add(page, 'Plank');
	await exercise(page, 'Plank').getByRole('button', { name: 'Add set' }).tap();
	const shown = async (row: Locator) => {
		const read = (name: string) =>
			field(row, name).evaluate((e: HTMLInputElement) => Number(e.value || e.placeholder));
		return (await read('Minutes')) * 60 + (await read('Seconds'));
	};
	for (const [number, name, text, seconds] of [
		[1, 'Minutes', '2', 120],
		[2, 'Seconds', '45', 45],
	] as const) {
		const row = set(page, 'Plank', number);
		expect(await shown(row)).toBe(90);
		await field(row, name).fill(text);
		expect(await shown(row)).toBe(seconds);
		await done(row).tap();
		await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
		expect(await shown(row)).toBe(seconds);
	}
	const plank = (await saved(page)).sets.filter(({ exerciseId }) => exerciseId === 'Plank');
	expect(plank.map(({ seconds }) => seconds).sort()).toEqual([120, 45, 90]);
});

test('emptying a field of a done set key by key never changes its numbers', async ({ page }) => {
	await start(page);
	await add(page, 'Barbell Squat');
	const row = set(page, 'Barbell Squat', 1);
	await field(row, 'Weight (kg)').fill('80');
	await field(row, 'Reps').fill('12');
	await done(row).tap();
	await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
	const phone = async () => {
		const [only] = (await saved(page)).sets;
		return [only?.weight, only?.reps, only?.doneAt !== null];
	};
	for (const [name, text] of [
		['Weight (kg)', '80'],
		['Reps', '12'],
	] as const) {
		const input = field(row, name);
		await input.tap();
		await input.press('End');
		await input.press('Backspace');
		// Not even for a moment: the app may be closed with the field half typed.
		await page.waitForTimeout(150);
		expect(await phone()).toEqual([80, 12, true]);
		await input.press('Backspace');
		await expect(input).toHaveValue('');
		await page.waitForTimeout(150);
		expect(await phone()).toEqual([80, 12, true]);
		await input.blur();
		await expect(input).toHaveValue(text);
		await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
	}
	// A real correction, typed the same way, is kept.
	const weight = field(row, 'Weight (kg)');
	await weight.tap();
	await weight.press('End');
	await weight.press('Backspace');
	await weight.press('Backspace');
	await weight.pressSequentially('75');
	await weight.blur();
	await expect.poll(phone).toEqual([75, 12, true]);
	await page.reload();
	await expect(field(row, 'Weight (kg)')).toHaveValue('75');
	await expect(field(row, 'Reps')).toHaveValue('12');
});

test('emptying half of a done time never changes it', async ({ page }) => {
	await start(page);
	await add(page, 'Plank');
	const row = set(page, 'Plank', 1);
	const [minutes, seconds] = [field(row, 'Minutes'), field(row, 'Seconds')];
	await minutes.fill('1');
	await seconds.fill('30');
	await done(row).tap();
	await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
	const phone = async () => (await saved(page)).sets.map((only) => [only.seconds, !!only.doneAt]);
	for (const [input, keys] of [
		[seconds, 2],
		[minutes, 1],
	] as const) {
		await input.tap();
		await input.press('End');
		for (let key = 0; key < keys; key++) await input.press('Backspace');
		await expect(input).toHaveValue('');
		await expect.poll(phone).toEqual([[90, true]]);
		// Nor does the row say another time meanwhile.
		await expect(input).not.toHaveAttribute('placeholder', /^0+$/);
		await input.blur();
		await expect(minutes).toHaveValue('1');
		await expect(seconds).toHaveValue('30');
		await expect.poll(phone).toEqual([[90, true]]);
	}
	// Emptied and marked not done, with the field still focused: the time is still there.
	await seconds.tap();
	await seconds.press('End');
	await seconds.press('Backspace');
	await seconds.press('Backspace');
	await done(row).tap();
	await expect(done(row)).toHaveAttribute('aria-pressed', 'false');
	await expect(seconds).toHaveValue('30');
	await done(row).tap();
	await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
	// Real corrections are kept, a time under a minute too.
	await minutes.fill('');
	await minutes.pressSequentially('0');
	await seconds.fill('');
	await seconds.pressSequentially('45');
	await seconds.blur();
	await expect.poll(phone).toEqual([[45, true]]);
	await page.reload();
	await expect(minutes).toHaveValue('0');
	await expect(seconds).toHaveValue('45');
});

for (const [from, to] of [
	['1:00', '0:45'],
	['0:45', '1:00'],
	['2:00', '0:45'],
	['1:30', '2:15'],
] as const) {
	for (const order of ['Minutes', 'Seconds'] as const) {
		test(`a done time is corrected from ${from} to ${to}, ${order.toLowerCase()} first`, async ({
			page,
		}) => {
			await start(page);
			await add(page, 'Plank');
			const row = set(page, 'Plank', 1);
			const type = async (time: string, first: 'Minutes' | 'Seconds') => {
				const [minutes = '', seconds = ''] = time.split(':');
				const both = [
					['Minutes', minutes],
					['Seconds', seconds],
				] as const;
				for (const [name, text] of first === 'Minutes' ? both : [...both].reverse()) {
					const input = field(row, name);
					await input.tap();
					await input.press('End');
					for (const _ of await input.inputValue()) await input.press('Backspace');
					await input.pressSequentially(text);
				}
			};
			await type(from, 'Minutes');
			await done(row).tap();
			await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
			await type(to, order);
			await page.getByRole('heading', { level: 1 }).tap();
			await page
				.locator('input:focus')
				.blur({ timeout: 300 })
				.catch(() => {});
			const [minutes = '', seconds = ''] = to.split(':');
			await expect(field(row, 'Minutes')).toHaveValue(minutes);
			await expect(field(row, 'Seconds')).toHaveValue(seconds);
			const total = Number(minutes) * 60 + Number(seconds);
			await expect.poll(async () => (await saved(page)).sets[0]?.seconds).toBe(total);
			await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
		});
	}
}

test('a correction is saved also when the screen is left or the workout finished right away', async ({
	page,
}) => {
	await start(page);
	await add(page, 'Barbell Squat');
	const row = set(page, 'Barbell Squat', 1);
	await field(row, 'Weight (kg)').fill('80');
	await field(row, 'Reps').fill('12');
	await done(row).tap();
	await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
	await leaveTo(page, 'Settings');
	await page.getByRole('link', { name: 'Workout', exact: true }).tap();
	await field(row, 'Weight (kg)').fill('85');
	// The phone's own Back: nothing on the page takes the focus.
	await page.evaluate(() => history.back());
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
	await expect.poll(async () => (await saved(page)).sets[0]?.weight).toBe(85);
	await page.getByRole('link', { name: 'Workout', exact: true }).tap();
	await expect(field(row, 'Weight (kg)')).toHaveValue('85');
	await field(row, 'Reps').fill('10');
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).tap();
	await expect(page.getByRole('status')).toHaveText('Workout saved.');
	expect((await saved(page)).sets).toMatchObject([{ weight: 85, reps: 10 }]);
});

for (const [how, unload] of [
	['reloading', (page: Page) => page.reload()],
	['closing the tab', (page: Page) => page.close({ runBeforeUnload: true })],
] as const) {
	test(`${how} in the middle of a correction keeps the old numbers`, async ({ page, context }) => {
		await start(page);
		await add(page, 'Barbell Squat');
		await add(page, 'Plank');
		const squat = set(page, 'Barbell Squat', 1);
		const plank = set(page, 'Plank', 1);
		await field(squat, 'Weight (kg)').fill('80');
		await field(squat, 'Reps').fill('12');
		await field(plank, 'Minutes').fill('1');
		await field(plank, 'Seconds').fill('00');
		for (const row of [squat, plank]) {
			await done(row).tap();
			await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
		}
		const other = await context.newPage();
		await other.goto('/settings');
		for (const [name, label, text] of [
			['Barbell Squat', 'Weight (kg)', '8'],
			['Barbell Squat', 'Reps', '1'],
			['Plank', 'Seconds', '45'],
		] as const) {
			const tab = await context.newPage();
			await tab.goto('/');
			const input = field(set(tab, name, 1), label);
			await input.tap();
			await input.press('End');
			await input.press('Backspace');
			await input.press('Backspace');
			await input.pressSequentially(text);
			await Promise.all([
				how === 'reloading' ? tab.waitForEvent('load') : tab.waitForEvent('close'),
				unload(tab),
			]);
			await other.waitForTimeout(200);
			const { sets: rows } = await saved(other);
			const of = (id: string) => rows.find(({ exerciseId }) => exerciseId === id);
			expect(of('Barbell_Squat')).toMatchObject({ weight: 80, reps: 12 });
			expect(of('Plank')).toMatchObject({ seconds: 60 });
			expect(rows.every(({ doneAt }) => doneAt !== null)).toBe(true);
			if (how === 'reloading') await tab.close();
		}
	});
}

test('a set shows as done only after it is on the phone', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	const pullups = set(page, 'Pullups', 1);
	await field(pullups, 'Reps').fill('12');
	await expect.poll(async () => (await saved(page)).sets[0]?.reps).toBe(12);
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await done(pullups).tap();
	await page.waitForTimeout(500);
	await expect(done(pullups)).toHaveAttribute('aria-pressed', 'false');
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await expect(done(pullups)).toHaveAttribute('aria-pressed', 'true');
	expect((await saved(page)).sets[0]?.doneAt).toBeGreaterThan(0);
});

test('a failed save is shown, never looks done, and can be tried again', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	const pullups = set(page, 'Pullups', 1);
	await field(pullups, 'Reps').fill('12');
	await expect.poll(async () => (await saved(page)).sets[0]?.reps).toBe(12);
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await done(pullups).tap();
	await expect(pullups.getByRole('alert')).toHaveText('Couldn’t save this set. Try again.');
	await expect(done(pullups)).toHaveAttribute('aria-pressed', 'false');
	await expect(field(pullups, 'Reps')).toHaveValue('12');
	expect((await saved(page)).sets[0]?.doneAt).toBeNull();
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await done(pullups).tap();
	await expect(done(pullups)).toHaveAttribute('aria-pressed', 'true');
	await expect(pullups.getByRole('alert')).toHaveCount(0);

	// A correction that could not be saved is kept, and saved with the next change.
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await field(pullups, 'Reps').fill('13');
	await field(pullups, 'Reps').blur();
	await expect(pullups.getByRole('alert')).toBeVisible();
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await exercise(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await expect(sets(page, 'Pullups')).toHaveCount(2);
	await expect.poll(async () => (await saved(page)).sets[0]?.reps).toBe(13);
	await expect(pullups.getByRole('alert')).toHaveCount(0);
});

test('changes made while another is being saved are all kept', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Barbell Squat');
	await exercise(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	const [first, second] = [set(page, 'Barbell Squat', 1), set(page, 'Barbell Squat', 2)];
	await field(first, 'Weight (kg)').fill('80');
	await field(first, 'Reps').fill('8');
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await done(first).tap();
	await field(first, 'Reps').fill('9');
	await field(second, 'Weight (kg)').fill('85');
	await field(second, 'Reps').fill('5');
	await done(second).tap();
	await exercise(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await expect(done(first)).toHaveAttribute('aria-pressed', 'true');
	await expect(done(second)).toHaveAttribute('aria-pressed', 'true');
	await expect(field(first, 'Reps')).toHaveValue('9');
	await expect.poll(async () => (await saved(page)).sets.length).toBe(3);
	const phone = await saved(page);
	expect(phone.sets.map(({ weight, reps }) => [weight, reps]).slice(0, 2)).toEqual([
		[80, 9],
		[85, 5],
	]);
	expect(phone.sets.map(({ doneAt }) => doneAt !== null)).toEqual([true, true, false]);
	expect(phone.workouts).toHaveLength(1);
});

test('changes to the exercises made while another is being saved are all kept', async ({
	page,
}) => {
	await controlWrites(page);
	await start(page);
	for (const name of ['Barbell Squat', 'Pullups', 'Plank']) await add(page, name);
	const pullups = set(page, 'Pullups', 1);
	await field(pullups, 'Reps').fill('12');
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await done(pullups).tap();
	await page.getByRole('button', { name: 'Options for Barbell Squat' }).tap();
	await page.getByRole('button', { name: 'Remove exercise' }).tap();
	await page.getByRole('button', { name: 'Options for Plank' }).tap();
	await page.getByRole('button', { name: 'Move up' }).tap();
	await expect(names(page)).toHaveText(['Plank', 'Pullups']);
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await expect(done(pullups)).toHaveAttribute('aria-pressed', 'true');
	await expect
		.poll(async () => (await saved(page)).workouts[0]?.exerciseIds)
		.toEqual(['Plank', 'Pullups']);
	expect((await saved(page)).sets).toHaveLength(2);
	await page.reload();
	await expect(names(page)).toHaveText(['Plank', 'Pullups']);
});

test('an exercise that could not be added says so, and is really there after trying again', async ({
	page,
}) => {
	await controlWrites(page);
	await start(page);
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Pullups');
	const row = page.getByRole('main').getByRole('listitem').getByText('Pullups', { exact: true });
	await expect(row).toBeVisible();
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await row.tap();
	await expect(page.getByRole('alert')).toHaveText('Couldn’t add this exercise. Try again.');
	await expect(page.getByRole('alert')).toBeInViewport();
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await row.tap();
	await expect(exercise(page, 'Pullups')).toBeVisible();
	const phone = await saved(page);
	expect(phone.workouts[0]?.exerciseIds).toEqual(['Pullups']);
	expect(phone.sets).toHaveLength(1);
	await page.reload();
	await expect(sets(page, 'Pullups')).toHaveCount(1);
});

test('a removal that could not be saved is saved later, and never comes back', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Barbell Squat');
	await add(page, 'Pullups');
	await exercise(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	for (const number of [1, 2]) {
		await field(set(page, 'Pullups', number), 'Reps').fill(String(number + 10));
		await done(set(page, 'Pullups', number)).tap();
		await expect(done(set(page, 'Pullups', number))).toHaveAttribute('aria-pressed', 'true');
	}
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await set(page, 'Pullups', 1).getByRole('button', { name: 'Options for set 1' }).tap();
	await page.getByRole('button', { name: 'Remove set' }).tap();
	await expect(page.getByRole('alert').first()).toBeVisible();
	await page.getByRole('button', { name: 'Options for Barbell Squat' }).tap();
	await page.getByRole('button', { name: 'Remove exercise' }).tap();
	await expect(names(page)).toHaveText(['Pullups']);
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).tap();
	// The Undo message may still be leaving.
	await expect(page.getByRole('status').filter({ hasText: 'Workout saved.' })).toBeVisible();
	const phone = await saved(page);
	expect(phone.workouts[0]?.exerciseIds).toEqual(['Pullups']);
	expect(phone.sets).toMatchObject([{ exerciseId: 'Pullups', reps: 12 }]);
});

test('a workout that could not be finished stays open with everything in it', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	const pullups = set(page, 'Pullups', 1);
	await field(pullups, 'Reps').fill('12');
	await done(pullups).tap();
	await expect(done(pullups)).toHaveAttribute('aria-pressed', 'true');
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	const dialog = page.getByRole('dialog', { name: 'Finish workout?' });
	// The number keyboard must not jump up and cover the buttons.
	await expect(dialog.getByRole('textbox')).not.toBeFocused();
	await dialog.getByRole('textbox').fill('Back');
	await dialog.getByRole('button', { name: 'Finish workout' }).tap();
	await expect(dialog.getByRole('alert')).toBeVisible();
	expect((await saved(page)).workouts[0]?.finishedAt).toBe(0);
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await dialog.getByRole('button', { name: 'Finish workout' }).tap();
	await expect(page.getByRole('status')).toHaveText('Workout saved.');
	expect((await saved(page)).workouts[0]).toMatchObject({ name: 'Back' });
	// Old news once the person has been somewhere else.
	await page.getByRole('link', { name: 'Settings', exact: true }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
	await page.getByRole('link', { name: 'Workout', exact: true }).tap();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await expect(page.getByText('Workout saved.')).toHaveCount(0);
});

test('there is never more than one open workout', async ({ page }) => {
	await page.goto('/workout/add');
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	expect(new URL(page.url()).pathname).toBe('/');
	await page.getByRole('button', { name: 'Start workout' }).evaluate((button: HTMLElement) => {
		button.click();
		button.click();
	});
	await expect(page.getByRole('link', { name: 'Add exercise' })).toBeVisible();
	await page.waitForTimeout(200);
	expect((await saved(page)).workouts).toHaveLength(1);
});

test('closing the app in the middle of a workout loses nothing', async ({ baseURL }) => {
	const phone = await openPhone(baseURL);
	try {
		let { page } = await phone.open();
		await start(page);
		await add(page, 'Barbell Squat');
		await add(page, 'Pullups');
		const squat = () => set(page, 'Barbell Squat', 1);
		await field(squat(), 'Weight (kg)').fill('82.5');
		await field(squat(), 'Reps').fill('8');
		await done(squat()).tap();
		await expect(done(squat())).toHaveAttribute('aria-pressed', 'true');
		await field(set(page, 'Pullups', 1), 'Reps').fill('11');
		await expect
			.poll(async () => (await saved(page)).sets.some(({ reps }) => reps === 11))
			.toBe(true);

		const check = async () => {
			await expect(names(page)).toHaveText(['Barbell Squat', 'Pullups']);
			await expect(done(squat())).toHaveAttribute('aria-pressed', 'true');
			await expect(field(squat(), 'Weight (kg)')).toHaveValue('82.5');
			await expect(field(set(page, 'Pullups', 1), 'Reps')).toHaveValue('11');
			await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'false');
		};
		// Another tab and back, a reload, and the app really closed.
		await leaveTo(page, 'Settings');
		await page.getByRole('link', { name: 'Workout', exact: true }).tap();
		await check();
		await page.reload();
		await check();
		({ page } = await phone.open());
		await page.goto('/');
		await check();
		expect((await saved(page)).workouts).toHaveLength(1);
	} finally {
		await phone.dispose();
	}
});

test('an open workout that can not be read is never hidden behind "Start workout"', async ({
	page,
}) => {
	await start(page);
	await add(page, 'Pullups');
	await page.addInitScript(() => {
		const { open } = IDBFactory.prototype;
		IDBFactory.prototype.open = function (...args) {
			if (!document.documentElement.dataset.repaired) throw new DOMException('broken');
			return open.apply(this, args);
		};
	});
	await page.reload();
	await expect(page.getByText('Couldn’t open your workout.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Start workout' })).toHaveCount(0);
	await page.evaluate(() => {
		document.documentElement.dataset.repaired = 'yes';
	});
	await page.getByRole('button', { name: 'Try again' }).tap();
	await expect(exercise(page, 'Pullups')).toBeVisible();
});

test('nothing that gets the focus hides behind the undo message', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 600 });
	await start(page);
	for (const name of ['Barbell Squat', 'Pullups', 'Plank', 'Crunches']) await add(page, name);
	await exercise(page, 'Plank').getByRole('button', { name: 'Options for Plank' }).tap();
	await page.getByRole('button', { name: 'Remove exercise' }).tap();
	await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
	await expect(page.locator('dialog:visible')).toHaveCount(0);
	await still(page);
	const { gap, hidden } = await page.evaluate(() => {
		const toast = document.querySelector('main .glass') as HTMLElement;
		const top = toast.getBoundingClientRect().top;
		const bar = document.querySelector('body section.glass')?.getBoundingClientRect().top ?? 0;
		const hidden: string[] = [];
		for (const element of document.querySelectorAll<HTMLElement>(
			'main button, main input, main a',
		)) {
			if (toast.contains(element) || !element.checkVisibility()) continue;
			scrollTo(0, 0);
			element.focus();
			if (element.getBoundingClientRect().bottom > top) hidden.push(element.outerHTML.slice(0, 80));
		}
		return { gap: bar - toast.getBoundingClientRect().bottom, hidden };
	});
	expect(hidden).toEqual([]);
	expect(gap).toBe(8);
});

test('sets and exercises can be removed, brought back and moved', async ({ page }) => {
	await start(page);
	for (const name of ['Barbell Squat', 'Pullups', 'Plank']) await add(page, name);
	// Adding one that is already there changes nothing.
	await add(page, 'Pullups');
	await expect(names(page)).toHaveText(['Barbell Squat', 'Pullups', 'Plank']);
	await expect(sets(page, 'Pullups')).toHaveCount(1);

	await field(set(page, 'Pullups', 1), 'Reps').fill('12');
	await done(set(page, 'Pullups', 1)).tap();
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
	await exercise(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await field(set(page, 'Pullups', 2), 'Reps').fill('9');

	const undo = page.getByRole('button', { name: 'Undo' });
	await set(page, 'Pullups', 1).getByRole('button', { name: 'Options for set 1' }).tap();
	await page.getByRole('button', { name: 'Remove set' }).tap();
	await expect(sets(page, 'Pullups')).toHaveCount(1);
	await expect(field(set(page, 'Pullups', 1), 'Reps')).toHaveValue('9');
	await undo.tap();
	await expect(sets(page, 'Pullups')).toHaveCount(2);
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
	await expect(field(set(page, 'Pullups', 1), 'Reps')).toHaveValue('12');

	const options = (name: string) => page.getByRole('button', { name: `Options for ${name}` });
	await options('Pullups').tap();
	await page.getByRole('button', { name: 'Remove exercise' }).tap();
	await expect(names(page)).toHaveText(['Barbell Squat', 'Plank']);
	await expect.poll(async () => (await saved(page)).sets.length).toBe(2);
	await undo.tap();
	await expect(names(page)).toHaveText(['Barbell Squat', 'Pullups', 'Plank']);
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
	await expect(field(set(page, 'Pullups', 2), 'Reps')).toHaveValue('9');

	await options('Plank').tap();
	await page.getByRole('button', { name: 'Move up' }).tap();
	await expect(names(page)).toHaveText(['Barbell Squat', 'Plank', 'Pullups']);
	await options('Barbell Squat').tap();
	await page.getByRole('button', { name: 'Move down' }).tap();
	await expect(names(page)).toHaveText(['Plank', 'Barbell Squat', 'Pullups']);
	await expect
		.poll(async () => (await saved(page)).workouts[0]?.exerciseIds)
		.toEqual(['Plank', 'Barbell_Squat', 'Pullups']);
	await page.reload();
	await expect(names(page)).toHaveText(['Plank', 'Barbell Squat', 'Pullups']);
	await expect(sets(page, 'Pullups')).toHaveCount(2);
});

test('a sheet opens from the bottom and closes by drag, tap outside or Escape', async ({
	page,
}) => {
	await start(page);
	await add(page, 'Pullups');
	const opener = page.getByRole('button', { name: 'Options for Pullups' });
	const sheet = page.getByRole('dialog', { name: 'Pullups' });
	const height = page.viewportSize()?.height ?? 0;
	const open = async () => {
		await opener.tap();
		await expect(sheet).toBeVisible();
		await expect(sheet.getByRole('heading')).toBeFocused();
		// On the bottom edge, once it has arrived.
		await expect
			.poll(async () => {
				const box = await sheet.boundingBox();
				return Math.round((box?.y ?? 0) + (box?.height ?? 0));
			})
			.toBe(height);
	};
	const closed = async () => {
		await expect(sheet).toBeHidden();
		await expect(opener).toBeFocused();
		await expect(exercise(page, 'Pullups')).toBeVisible();
	};
	const drag = async (by: number, isThrow = false) => {
		// From a button, where a finger usually lands: it must not be pressed.
		const box = await sheet.getByRole('button', { name: 'Remove exercise' }).boundingBox();
		const y = (box?.y ?? 0) + 20;
		await page.mouse.move(100, y);
		await page.mouse.down();
		await page.mouse.move(100, y + by, { steps: 8 });
		if (!isThrow) await page.waitForTimeout(120);
		await page.mouse.up();
	};

	await open();
	await page.keyboard.press('Escape');
	await closed();
	await open();
	await page.touchscreen.tap(100, 60);
	await closed();
	await open();
	await drag(40);
	await expect
		.poll(async () => {
			const box = await sheet.boundingBox();
			return Math.round((box?.y ?? 0) + (box?.height ?? 0));
		})
		.toBe(height);
	// The drag is over: the keyboard works at the first press.
	await sheet.getByRole('button', { name: 'Remove exercise' }).focus();
	await page.keyboard.press('Enter');
	await expect(exercise(page, 'Pullups')).toHaveCount(0);
	await page.getByRole('button', { name: 'Undo' }).tap();
	await open();
	await drag(300);
	await closed();
	await open();
	await drag(70, true);
	await closed();
	// The page scrolls again.
	expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
});

test('a sheet that no longer fits, as after turning the phone, can be scrolled', async ({
	page,
}) => {
	await start(page);
	await add(page, 'Pullups');
	await field(set(page, 'Pullups', 1), 'Reps').fill('5');
	await done(set(page, 'Pullups', 1)).tap();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	const sheet = page.getByRole('dialog', { name: 'Finish workout?' });
	const touch = () => sheet.evaluate((element) => getComputedStyle(element).touchAction);
	await expect.poll(touch).toBe('pan-x pinch-zoom');
	await page.setViewportSize({ width: 740, height: 320 });
	await expect.poll(touch).toBe('pan-y');
	await page.setViewportSize({ width: 390, height: 740 });
	await expect.poll(touch).toBe('pan-x pinch-zoom');
});

test('the finish sheet counts a set as soon as it is saved', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	await field(set(page, 'Pullups', 1), 'Reps').fill('5');
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await done(set(page, 'Pullups', 1)).tap();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	const sheet = page.getByRole('dialog', { name: 'Finish workout?' });
	await expect(sheet).toContainText('No sets done yet.');
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await expect(sheet).toContainText('1 set done.');
	await expect(sheet.getByRole('button', { name: 'Finish workout' })).toBeVisible();
});

test('a set saved while discarding is asked about takes the question back', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	await field(set(page, 'Pullups', 1), 'Reps').fill('5');
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await done(set(page, 'Pullups', 1)).tap();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await page.getByRole('dialog').getByRole('button', { name: 'Discard workout' }).tap();
	const sure = page.getByRole('button', { name: 'Yes, discard it' });
	await expect(sure).toBeVisible();
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await expect(sure).toHaveCount(0);
	await expect(page.getByRole('dialog')).toContainText('1 set done.');
});

test('a sheet keeps its title while it leaves', async ({ page }) => {
	await start(page);
	await add(page, 'Pullups');
	await exercise(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await set(page, 'Pullups', 2).getByRole('button', { name: 'Options for set 2' }).tap();
	const title = page.locator('dialog h2').filter({ hasText: 'Pullups' });
	await expect(title).toHaveText('Set 2 · Pullups');
	await page.getByRole('button', { name: 'Remove set' }).tap();
	await expect(sets(page, 'Pullups')).toHaveCount(1);
	await expect(title).toHaveText('Set 2 · Pullups');
});

test('a sheet stays open while it is saving, however often it is asked to close', async ({
	page,
}) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	await field(set(page, 'Pullups', 1), 'Reps').fill('5');
	await done(set(page, 'Pullups', 1)).tap();
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
	await exercise(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	const sheet = page.getByRole('dialog', { name: 'Finish workout?' });
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await sheet.getByRole('button', { name: 'Finish workout' }).tap();
	for (let press = 0; press < 3; press++) await page.keyboard.press('Escape');
	await page.waitForTimeout(300);
	await expect(sheet).toBeVisible();
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await expect(sheet.getByRole('alert')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
});

test('a workout with nothing done can only be continued or discarded', async ({ page }) => {
	await start(page);
	await add(page, 'Pullups');
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	const dialog = page.getByRole('dialog', { name: 'Finish workout?' });
	await expect(dialog).toContainText('No sets done yet.');
	await expect(dialog.getByRole('button', { name: 'Finish workout' })).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Discard workout' }).tap();
	const sure = page.getByRole('dialog', { name: 'Discard this workout?' });
	await sure.getByRole('button', { name: 'Keep going' }).tap();
	await expect(exercise(page, 'Pullups')).toBeVisible();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await dialog.getByRole('button', { name: 'Discard workout' }).tap();
	await sure.getByRole('button', { name: 'Yes, discard it' }).tap();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await expect(page.getByText('Workout saved.')).toHaveCount(0);
	expect(await saved(page)).toEqual({ workouts: [], sets: [] });
});

test('an exercise that does not exist yet can be created and goes into the workout', async ({
	page,
}) => {
	await start(page);
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Zercher sled');
	await page.getByRole('link', { name: 'Create “Zercher sled”' }).tap();
	await page.getByRole('group', { name: 'How it’s logged' }).getByText('Time').tap();
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(exercise(page, 'Zercher sled')).toBeVisible();
	expect(new URL(page.url()).pathname).toBe('/');
	await expect(field(set(page, 'Zercher sled', 1), 'Minutes')).toBeVisible();
	await page.reload();
	await expect(exercise(page, 'Zercher sled')).toBeVisible();
});

test('a new exercise that could not be added says so, and Save tries again', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Zercher sled');
	await page.getByRole('link', { name: 'Create “Zercher sled”' }).tap();
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByRole('alert')).toHaveText('Couldn’t add this exercise. Try again.');
	await expect(page.getByRole('alert')).toBeInViewport();
	expect(new URL(page.url()).pathname).toBe('/exercises/new');
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(exercise(page, 'Zercher sled')).toBeVisible();
	await page.reload();
	await expect(exercise(page, 'Zercher sled')).toBeVisible();
	await page.goto('/exercises');
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Zercher sled');
	await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1);
});

test('an added exercise is on screen and has the focus', async ({ page }) => {
	await start(page);
	for (const name of ['Barbell Squat', 'Pullups', 'Plank', 'Barbell Curl', 'Leg Extensions']) {
		await add(page, name);
		await expect(names(page).filter({ hasText: name })).toBeInViewport();
		await expect(set(page, name, 1)).toBeInViewport();
		await expect(exercise(page, name).locator(':focus')).toHaveCount(1);
		// The keyboard must not open by itself.
		await expect(page.locator('input:focus')).toHaveCount(0);
	}
});

test('a change that could not be saved says so wherever the page is scrolled', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	for (const name of ['Barbell Squat', 'Pullups', 'Plank', 'Barbell Curl', 'Leg Extensions']) {
		await add(page, name);
	}
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	const last = exercise(page, 'Leg Extensions');
	const alert = page.getByRole('main').getByRole('alert');
	const inTheClear = () =>
		alert.evaluate((e) => {
			const { left, top, width, height } = e.getBoundingClientRect();
			return e.contains(document.elementFromPoint(left + width / 2, top + height / 2));
		});
	await last.getByRole('button', { name: 'Add set' }).tap();
	await expect(alert).toHaveText('Couldn’t save that change. Try again.');
	await expect(alert).toBeInViewport({ ratio: 1 });
	expect(await inTheClear()).toBe(true);
	await last.getByRole('button', { name: 'Options for set 1' }).tap();
	await page.getByRole('button', { name: 'Remove set' }).tap();
	await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
	await expect(alert).toBeInViewport({ ratio: 1 });
	expect(await inTheClear()).toBe(true);
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await page.getByRole('button', { name: 'Undo' }).tap();
	await expect(alert).toHaveCount(0);
	expect((await saved(page)).sets).toHaveLength(6);
});

test('a workout finished in another window says so and stays finished', async ({
	page,
	context,
}) => {
	await start(page);
	await add(page, 'Pullups');
	await field(set(page, 'Pullups', 1), 'Reps').fill('12');
	await done(set(page, 'Pullups', 1)).tap();
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
	const other = await context.newPage();
	await other.goto('/');
	await expect(exercise(other, 'Pullups')).toBeVisible();
	await page.getByRole('button', { name: 'Finish', exact: true }).tap();
	await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).tap();
	await expect(page.getByRole('status')).toHaveText('Workout saved.');

	await exercise(other, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await expect(other.getByRole('alert')).toHaveText(
		'This workout was changed in another window. Check your last change.',
	);
	await expect(other.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await page.reload();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	expect((await saved(page)).sets).toHaveLength(1);
});

test('typing in a window left behind saves no half number, and the message stays', async ({
	page,
	context,
}) => {
	await start(page);
	await add(page, 'Barbell Squat');
	const other = await context.newPage();
	await other.goto('/');
	await expect(exercise(other, 'Barbell Squat')).toBeVisible();
	await exercise(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	await expect.poll(async () => (await saved(page)).sets.length).toBe(2);

	const first = set(other, 'Barbell Squat', 1);
	await field(first, 'Weight (kg)').tap();
	await other.keyboard.type('100', { delay: 90 });
	const message = other.getByRole('alert');
	const text = 'This workout was changed in another window. Check your last change.';
	await expect(message).toHaveText(text);
	await expect(sets(other, 'Barbell Squat')).toHaveCount(2);
	await expect(field(first, 'Weight (kg)')).toHaveValue('');
	expect((await saved(other)).sets.map(({ weight }) => weight)).toEqual([null, null]);

	// Later changes are saved, and only the person puts the message away.
	await field(first, 'Weight (kg)').fill('100');
	await expect.poll(async () => (await saved(other)).sets[0]?.weight).toBe(100);
	await expect(message).toHaveText(text);
	await other.getByRole('button', { name: 'Dismiss' }).tap();
	await expect(message).toHaveCount(0);
	await expect(field(first, 'Weight (kg)')).toHaveValue('100');
});

test('moving an exercise keeps the focus on its options', async ({ page }) => {
	await start(page);
	for (const name of ['Barbell Squat', 'Pullups', 'Plank']) await add(page, name);
	for (const [name, action] of [
		['Pullups', 'Move down'],
		['Barbell Squat', 'Move down'],
		['Pullups', 'Move up'],
	] as const) {
		const options = page.getByRole('button', { name: `Options for ${name}` });
		await options.tap();
		await page.getByRole('button', { name: action }).tap();
		await expect(options).toBeFocused();
	}
});

test.describe('in Portuguese', () => {
	test.use({ locale: 'pt-BR' });

	test('names and numbers are in Portuguese', async ({ page }) => {
		await addHistory(page);
		await page.reload();
		await page.getByRole('button', { name: 'Começar treino' }).tap();
		await page.getByRole('link', { name: 'Adicionar exercício' }).tap();
		await page.getByRole('searchbox').fill('barbell squat');
		await page.getByRole('main').getByRole('listitem').first().tap();
		const first = page.getByRole('group', { name: 'Série 1', exact: true });
		await expect(first).toContainText('82,5 × 8');
		await first.getByRole('button', { name: 'Feita', exact: true }).tap();
		await expect(first.getByRole('button', { name: 'Feita', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true',
		);
		await expect(first.getByRole('textbox', { name: 'Carga (kg)' })).toHaveValue('82,5');
	});
});

for (const colorScheme of ['light', 'dark'] as const) {
	test(`the workout screens fit a small phone and are accessible in the ${colorScheme} theme`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme });
		await page.setViewportSize({ width: 360, height: 740 });
		await addHistory(page);
		await start(page);
		const check = async (where: string) => {
			const { violations } = await scan(page);
			expect(violations.map(({ id, nodes }) => `${where} ${id}: ${nodes[0]?.html}`)).toEqual([]);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
			);
			expect(overflow, where).toBe(0);
		};
		await page.getByRole('link', { name: 'Add exercise' }).tap();
		await expect(page.getByRole('searchbox')).toBeVisible();
		await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible();
		await check('add');
		await page.goto('/');
		await add(page, 'Barbell Squat');
		await add(page, 'Plank');
		const squat = set(page, 'Barbell Squat', 1);
		await done(squat).tap();
		await expect(done(squat)).toHaveAttribute('aria-pressed', 'true');
		await check('workout');
		const targets = page.getByRole('main').locator('a, button, input');
		for (const target of await targets.all()) {
			const box = await target.boundingBox();
			if (!box) continue; // In a closed menu.
			expect(box.height, await target.evaluate((e) => e.outerHTML)).toBeGreaterThanOrEqual(48);
			expect(box.width).toBeGreaterThanOrEqual(48);
		}
		const check1 = await done(squat).boundingBox();
		expect(Math.min(check1?.width ?? 0, check1?.height ?? 0)).toBeGreaterThanOrEqual(48);
		// Big numbers open the number keyboard and never make the iPhone zoom in.
		const weight = field(squat, 'Weight (kg)');
		await expect(weight).toHaveAttribute('inputmode', 'decimal');
		await expect(field(squat, 'Reps')).toHaveAttribute('inputmode', 'numeric');
		const size = await weight.evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
		expect(size).toBeGreaterThanOrEqual(24);
		// Phones have different fonts: this is one of the widest.
		await weight.evaluate((e) => {
			e.style.fontFamily = 'Verdana, "DejaVu Sans"';
		});
		await weight.fill('1000.25');
		const cut = await weight.evaluate((e) => e.scrollWidth > e.clientWidth);
		expect(cut).toBe(false);
		await page.getByRole('button', { name: 'Finish', exact: true }).tap();
		await expect(page.getByRole('dialog', { name: 'Finish workout?' })).toBeVisible();
		await check('finish');
	});
}

test('marking a set done answers in under 100 ms with 5 years of workouts', async ({
	page,
	context,
}) => {
	test.setTimeout(90_000);
	await page.goto('/');
	await seedFiveYears(page);
	await start(page);
	await add(page, 'Barbell Squat');
	await expect(sets(page, 'Barbell Squat')).toHaveCount(5);
	const cdp = await context.newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
	const times: number[] = [];
	for (let number = 1; number <= 5; number++) {
		const box = done(set(page, 'Barbell Squat', number));
		await box.scrollIntoViewIfNeeded();
		await box.evaluate((element) => {
			window.marked = new Promise((resolve) => {
				element.addEventListener(
					'click',
					(event) => {
						const check = () => {
							if (element.getAttribute('aria-pressed') !== 'true') return;
							observer.disconnect();
							requestAnimationFrame(() => {
								// Runs right after this frame's layout and paint.
								const { port1, port2 } = new MessageChannel();
								port1.onmessage = () => resolve(performance.now() - event.timeStamp);
								port2.postMessage(null);
							});
						};
						const observer = new MutationObserver(check);
						observer.observe(element, { attributes: true, attributeFilter: ['aria-pressed'] });
					},
					{ capture: true, once: true },
				);
			});
		});
		await box.tap();
		times.push(await page.evaluate(() => window.marked));
	}
	const median = [...times].sort((a, b) => a - b)[2] ?? Number.POSITIVE_INFINITY;
	console.log(`marking a set done: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`);
	expect(median).toBeLessThan(DONE_MS);
});

test('memory does not grow during a long workout', async ({ page, context }) => {
	test.setTimeout(120_000);
	await addHistory(page);
	await start(page);
	const all = ['Barbell Squat', 'Pullups', 'Plank'];
	for (const name of all) await add(page, name);
	for (const name of all) {
		while ((await sets(page, name).count()) < 5) {
			const before = await sets(page, name).count();
			await exercise(page, name).getByRole('button', { name: 'Add set' }).tap();
			await expect(sets(page, name)).toHaveCount(before + 1);
		}
	}
	const cdp = await context.newCDPSession(page);
	const heap = async () => {
		await cdp.send('HeapProfiler.collectGarbage');
		await cdp.send('HeapProfiler.collectGarbage');
		return (await cdp.send('Runtime.getHeapUsage')).usedSize;
	};
	// Many more taps than 90 minutes need: every set marked, corrected and unmarked, 12 times.
	const rounds = async (count: number) =>
		page.evaluate(async (times) => {
			const boxes = [...document.querySelectorAll<HTMLElement>('main fieldset [aria-pressed]')];
			if (boxes.length !== 15) throw new Error(`${boxes.length} sets`);
			const until = async (check: () => boolean) => {
				for (let tries = 0; !check(); tries++) {
					if (tries > 500) throw new Error('a set never changed');
					await new Promise((resolve) => setTimeout(resolve, 4));
				}
			};
			for (let round = 0; round < times; round++) {
				for (const want of ['true', 'false']) {
					for (const box of boxes) {
						box.click();
						await until(() => box.getAttribute('aria-pressed') === want);
						const input = box.closest('fieldset')?.querySelector('input');
						if (!input) throw new Error('no field');
						input.value = String(10 + round);
						input.dispatchEvent(new Event('input', { bubbles: true }));
					}
				}
			}
		}, count);
	// The first rounds also fill the browser's own caches, once.
	await rounds(12);
	const before = await heap();
	await rounds(12);
	const grown = (await heap()) - before;
	console.log(
		`heap after a long workout: ${(before / KB).toFixed(0)} KB, ${(grown / KB).toFixed(0)} KB more`,
	);
	expect(grown).toBeLessThan(200 * KB);
});
