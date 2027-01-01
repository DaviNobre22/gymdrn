import {
	devices,
	expect,
	type Page,
	type PlaywrightTestArgs,
	type PlaywrightTestOptions,
	type PlaywrightWorkerArgs,
	test,
} from '@playwright/test';
import type { CustomExercise, Workout, WorkoutSet } from '../src/lib/db/types';
import { hevyFile, type Row, row } from '../src/lib/import/test/hevy-file';
import { scan } from './support/accessibility';
import { addDatabase } from './support/database';
import { hiddenFocus, tooWide } from './support/layout';
import { ownerApi } from './support/server';
import { controlWrites } from './support/writes';

const SCREEN = '/settings/import';
const day2 = { start_time: '11 Mar 2026, 08:00', end_time: '11 Mar 2026, 09:00' };
const day3 = { start_time: '12 Mar 2026, 08:00', end_time: '12 Mar 2026, 09:00' };
const bench = (more: Partial<Row> = {}) => row(more);
const squat = (more: Partial<Row> = {}) => row({ exercise_title: 'Squat (Barbell)', ...more });
const sled = (more: Partial<Row> = {}) => row({ exercise_title: 'Sled (Machine)', ...more });
/** 2 workouts, 4 sets, 3 exercises: 2 the library has and 1 it doesn't. */
const usual = [bench(), bench({ set_index: '1', reps: '6' }), sled(), squat(day2)];

const BENCH = 'Barbell Bench Press - Medium Grip';
const OWN = 'Added as your own exercises';
const MATCHED = 'Matched to our library';
const ALREADY_OWN = 'Already your own exercises';

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const group = (page: Page, name: string) =>
	page.getByRole('region', { name: new RegExp(`^${name} · \\d+$`) });
const rows = (page: Page, name: string) => group(page, name).getByRole('listitem');
const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

async function pick(page: Page, text: string, name = 'Choose file') {
	const chooser = page.waitForEvent('filechooser');
	await button(page, name).tap();
	await (await chooser).setFiles({
		...{ name: 'workouts.csv', mimeType: 'text/csv' },
		buffer: Buffer.from(text),
	});
}

/** The next file chosen is read only after a `read` event. Later ones are read at once. */
async function holdReading(page: Page) {
	await page.evaluate(() => {
		const { text } = File.prototype;
		File.prototype.text = async function () {
			File.prototype.text = text;
			await new Promise((resolve) => window.addEventListener('read', resolve, { once: true }));
			return text.call(this);
		};
	});
}

const read = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('read')));

async function review(page: Page, all: readonly Row[]) {
	await page.goto(SCREEN);
	await pick(page, hevyFile(all));
	await expect(title(page)).toHaveText('Check your import');
}

async function importAll(page: Page, all: readonly Row[], count: number) {
	await review(page, all);
	await button(page, /^Import \d/).tap();
	await expect(title(page)).toHaveText(count === 1 ? '1 workout added' : `${count} workouts added`);
}

/** Everything on the phone, as the app reads it. */
async function saved(page: Page) {
	await addDatabase(page);
	return page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const rows = await db.transact(
			['workouts', 'sets', 'customExercises'],
			'readonly',
			undefined,
			(tx) =>
				Promise.all([
					tx.objectStore('workouts').getAll(),
					tx.objectStore('sets').getAll(),
					tx.objectStore('customExercises').getAll(),
				]),
		);
		db.close();
		return rows as unknown as [Workout[], WorkoutSet[], CustomExercise[]];
	});
}

const exerciseIds = async (page: Page) => {
	const [, sets] = await saved(page);
	return [...new Set(sets.map((set) => set.exerciseId))].sort();
};

test('a Hevy file is shown first, then saved, and is in the history', async ({ page }) => {
	await page.goto('/settings');
	await page.getByRole('link', { name: /^Import from Hevy/ }).tap();
	await expect(title(page)).toHaveText('Import from Hevy');
	await expect(page.getByText('Export Data, then Export Workouts')).toBeVisible();
	await pick(page, hevyFile(usual));

	await expect(title(page)).toHaveText('Check your import');
	await expect(title(page)).toBeFocused();
	const main = page.getByRole('main');
	for (const text of [/2\s*workouts/, /4\s*sets/, /3\s*exercises/]) {
		await expect(main).toContainText(text);
	}
	await expect(main).toContainText('Mar 9, 2026 – Mar 11, 2026');
	await expect(rows(page, OWN)).toHaveCount(1);
	await expect(rows(page, OWN)).toContainText('Sled (Machine)');
	await expect(rows(page, OWN)).toContainText('Your own exercise');
	await expect(rows(page, OWN)).toContainText('1 set');
	await expect(rows(page, MATCHED)).toHaveCount(2);
	await expect(rows(page, MATCHED).first()).toContainText(BENCH);
	await expect(rows(page, MATCHED).first()).toContainText('Hevy: Bench Press (Barbell)');
	await expect(rows(page, MATCHED).first()).toContainText('2 sets');
	await expect(group(page, ALREADY_OWN)).toHaveCount(0);
	await expect(main).toContainText('An import can’t be undone.');
	await expect(main).not.toContainText('Some details stay in Hevy.');
	await expect(page.getByRole('heading', { name: 'Stays in Hevy' })).toHaveCount(0);
	const [before] = await saved(page);
	expect(before, 'nothing is saved before the button').toEqual([]);

	await button(page, 'Import 2 workouts').tap();
	await expect(title(page)).toHaveText('2 workouts added');
	await expect(title(page)).toBeFocused();
	await expect(main).toContainText('They are saved on this phone.');
	await expect(main, 'there is no account').not.toContainText('backup');
	const [workouts, sets, own] = await saved(page);
	expect([workouts.length, sets.length]).toEqual([2, 4]);
	expect(own).toMatchObject([{ name: 'Sled (Machine)' }]);

	await page.getByRole('link', { name: 'See history' }).tap();
	await expect(title(page)).toHaveText('History');
	await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(2);
	await page.getByRole('main').getByRole('listitem').last().tap();
	await expect(page.getByRole('main')).toContainText(BENCH);
	await expect(page.getByRole('main')).toContainText('Sled (Machine)');
});

test('matches are fixed by hand, and a newer export remembers them', async ({ page }) => {
	await review(page, usual);
	// An own exercise becomes one of the library's, found by searching.
	await button(page, /^Sled \(Machine\)/).tap();
	const sledSheet = sheet(page, 'Sled (Machine)');
	await expect(sledSheet).toContainText('1 set in Hevy');
	const keep = (name: string) =>
		sheet(page, name).getByRole('button', { name: /^Keep as my own exercise/ });
	await expect(keep('Sled (Machine)')).toHaveAttribute('aria-pressed', 'true');
	await sledSheet.getByRole('button', { name: 'Search the library' }).tap();
	const search = sledSheet.getByRole('searchbox', { name: 'Search exercises' });
	await expect(search).toBeFocused();
	await expect(sledSheet.getByRole('listitem')).toHaveCount(20);
	await expect(sledSheet).toContainText('Type more to see others.');
	await search.fill('plank');
	await expect(sledSheet, 'a plank is timed, a sled is not').toContainText('No exercises found.');
	await search.fill('leg press');
	await sledSheet.getByRole('listitem').getByText('Leg Press', { exact: true }).tap();
	const legPress = sledSheet.getByRole('button', { name: /^Leg Press/ });
	await expect(legPress).toHaveAttribute('aria-pressed', 'true');
	await expect(legPress).toBeFocused();
	await expect(search).toHaveCount(0);
	await sledSheet.getByRole('button', { name: 'Done' }).tap();
	await expect(sledSheet).toBeHidden();
	await expect(group(page, OWN)).toHaveCount(0);
	await expect(button(page, /^Leg Press.*Hevy: Sled \(Machine\)/)).toBeFocused();

	// A match that is wrong becomes an own exercise, also when the sheet is just dismissed.
	await button(page, /^Barbell Squat/).tap();
	await expect(
		sheet(page, 'Squat (Barbell)').getByRole('button', { name: /^Barbell Squat/ }),
	).toHaveAttribute('aria-pressed', 'true');
	await keep('Squat (Barbell)').tap();
	await page.keyboard.press('Escape');
	await expect(rows(page, OWN)).toContainText('Squat (Barbell)');
	await expect(button(page, /^Squat \(Barbell\)/)).toBeFocused();

	await button(page, 'Import 2 workouts').tap();
	await expect(title(page)).toHaveText('2 workouts added');
	const [, sets, own] = await saved(page);
	expect(own.map(({ name }) => name)).toEqual(['Squat (Barbell)']);
	const ids = [...new Set(sets.map((set) => set.exerciseId))].sort();
	expect(ids).toEqual(['Barbell_Bench_Press_-_Medium_Grip', 'Leg_Press', own[0]?.id].sort());

	await review(page, [...usual, sled(day3), squat(day3)]);
	const main = page.getByRole('main');
	await expect(main).toContainText('2 workouts in this file are already in gymdrn.');
	await expect(main).toContainText(/1\s*workout\b/);
	await expect(main).toContainText('Mar 12, 2026');
	await expect(main).not.toContainText('Mar 9, 2026');
	await expect(rows(page, MATCHED)).toHaveText([/^Leg Press/]);
	await expect(rows(page, ALREADY_OWN)).toHaveText([/^Squat \(Barbell\)/]);
	// It is the person's own already, so there is no second way to say so.
	await button(page, /^Squat \(Barbell\)/).tap();
	const squatSheet = sheet(page, 'Squat (Barbell)');
	await expect(squatSheet.getByRole('button', { name: /Your own exercise/ })).toHaveAttribute(
		'aria-pressed',
		'true',
	);
	await expect(keep('Squat (Barbell)')).toHaveCount(0);
	await squatSheet.getByRole('button', { name: 'Done' }).tap();
	await button(page, 'Import 1 workout').tap();
	await expect(title(page)).toHaveText('1 workout added');
	expect(await exerciseIds(page)).toEqual(ids);
});

test('a renamed own exercise is still offered once its name is matched to the library', async ({
	page,
}) => {
	const keep = sheet(page, 'Squat (Barbell)').getByRole('button', { name: /^Keep as my own/ });
	const done = sheet(page, 'Squat (Barbell)').getByRole('button', { name: 'Done' });
	await review(page, [squat()]);
	await button(page, /^Barbell Squat/).tap();
	await keep.tap();
	await done.tap();
	await button(page, 'Import 1 workout').tap();
	await expect(title(page)).toHaveText('1 workout added');
	await addDatabase(page);
	const ownId = await page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const [own] = await db.list('customExercises');
		if (own) await db.save({ customExercises: [{ ...own, name: 'Heavy squat' }] });
		db.close();
		return own?.id;
	});

	await review(page, [squat(), squat(day2)]);
	await button(page, /^Heavy squat/).tap();
	const dialog = sheet(page, 'Squat (Barbell)');
	await dialog.getByRole('button', { name: 'Search the library' }).tap();
	await dialog.getByRole('searchbox').fill('barbell squat');
	await dialog.getByRole('listitem').getByText('Barbell Squat', { exact: true }).tap();
	await done.tap();
	await button(page, 'Import 1 workout').tap();
	await expect(title(page)).toHaveText('1 workout added');

	await review(page, [squat(), squat(day2), squat(day3)]);
	await expect(rows(page, MATCHED)).toHaveText([/^Barbell Squat/]);
	await button(page, /^Barbell Squat/).tap();
	await expect(keep).toContainText('Heavy squat');
	await expect(keep).toHaveAttribute('aria-pressed', 'false');
	await keep.tap();
	await expect(keep).toHaveAttribute('aria-pressed', 'true');
	await expect(dialog.getByRole('button', { pressed: true })).toHaveCount(1);
	await done.tap();
	await expect(rows(page, ALREADY_OWN)).toHaveText([/^Heavy squat/]);
	await button(page, 'Import 1 workout').tap();
	await expect(title(page)).toHaveText('1 workout added');
	expect(await exerciseIds(page)).toEqual(['Barbell_Squat', ownId]);
});

/** A finger moving up. Chrome's own `synthesizeScrollGesture` moves nothing without a window. */
async function dragUp(page: Page, from: number, distance: number): Promise<void> {
	const cdp = await page.context().newCDPSession(page);
	const touch = (type: 'touchStart' | 'touchMove', y: number) =>
		cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x: 150, y }] });
	await touch('touchStart', from);
	for (let moved = 20; moved <= distance; moved += 20) {
		await touch('touchMove', from - moved);
		await page.waitForTimeout(16);
	}
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('the search in a sheet starts close, scrolls by finger and can be left', async ({ page }) => {
	await review(page, [row({ exercise_title: 'Lat Pulldown (Cable)' })]);
	await button(page, /^Lat Pulldown/).tap();
	const dialog = sheet(page, 'Lat Pulldown (Cable)');
	const openSearch = dialog.getByRole('button', { name: 'Search the library' });
	await openSearch.tap();
	const results = dialog.getByRole('listitem');
	await expect(results).toHaveCount(20);
	await expect(results.first()).toContainText('Pulldown');
	await page.waitForTimeout(400);

	const top = async () => (await results.nth(3).boundingBox())?.y ?? 0;
	const before = await top();
	await dragUp(page, before + 20, 200);
	await expect.poll(top).toBeLessThan(before - 100);
	await expect(dialog).toBeVisible();
	// A tap on a list that still glides only stops it.
	let last = 0;
	await expect
		.poll(async () => {
			const moved = (await top()) - last;
			last += moved;
			return moved;
		})
		.toBe(0);

	await dialog.getByRole('button', { name: 'Back', exact: true }).tap();
	await expect(openSearch).toBeFocused();
	await expect(results).toHaveCount(0);

	// It slides out as it was, not empty.
	const text = await dialog.getByRole('button', { name: 'Done' }).evaluate(async (done) => {
		const element = done.closest('dialog');
		(done as HTMLButtonElement).click();
		await new Promise((resolve) => setTimeout(resolve, 60));
		return element?.textContent;
	});
	expect(text).toContain('Lat Pulldown (Cable)');
	expect(text).toContain('Keep as my own exercise');
});

test('the same file again adds nothing and says so', async ({ page }) => {
	await importAll(page, usual, 2);
	const before = await saved(page);
	await page.goto(SCREEN);
	await pick(page, hevyFile(usual));
	await expect(title(page)).toHaveText('Nothing new');
	await expect(title(page)).toBeFocused();
	await expect(page.getByRole('main')).toContainText(
		'All 2 workouts in this file are already in gymdrn. Nothing was changed.',
	);
	expect(await saved(page)).toEqual(before);
	await pick(page, hevyFile([sled(day3)]), 'Choose another file');
	await expect(title(page)).toHaveText('Check your import');
});

test('a file that can’t be imported gets a clear reason, and another can be chosen', async ({
	page,
}) => {
	await page.goto(SCREEN);
	const whole = hevyFile(usual);
	const cases = [
		['measurements,weight\n1,2', 'This isn’t a Hevy workouts file.'],
		[hevyFile([]), 'This file has no workouts to import.'],
		[hevyFile([bench({ start_time: 'someday' })]), 'We couldn’t read the dates in this file.'],
		[whole.slice(0, -40), 'This file is damaged or incomplete.'],
		[' '.repeat(20_000_001), 'This isn’t a Hevy workouts file.'],
	] as const;
	let name = 'Choose file';
	for (const [text, reason] of cases) {
		await pick(page, text, name);
		name = 'Choose another file';
		await expect(page.getByRole('alert')).toContainText(reason);
		await expect(page.getByRole('alert')).toContainText('Nothing was saved.');
		await expect(button(page, name)).toBeFocused();
		await expect(page.getByText('Export Data, then Export Workouts')).toBeVisible();
	}
	// The same file, chosen twice, is read twice.
	await pick(page, cases[0][0], name);
	await expect(page.getByRole('alert')).toContainText(cases[0][1]);
	await pick(page, whole, name);
	await expect(title(page)).toHaveText('Check your import');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('everything that stays in Hevy is listed', async ({ page }) => {
	await review(page, [
		bench({ set_type: 'warmup' }),
		bench({ set_index: '1', exercise_notes: 'Slow', description: 'Good day', superset_id: '0' }),
		bench({ set_index: '2', rpe: '8', distance_km: '1', duration_seconds: '30' }),
		bench({ set_index: '3', reps: '', weight_kg: '' }),
		row({ exercise_title: 'Carry', reps: '', weight_kg: '20', duration_seconds: '40' }),
		row({ exercise_title: 'Carry', set_index: '1', reps: '', duration_seconds: '40' }),
	]);
	await expect(
		page.getByText('Some details stay in Hevy. They are listed at the end.'),
	).toBeInViewport();
	const stays = page.getByRole('region', { name: 'Stays in Hevy' });
	for (const text of [
		'1 warm-up set',
		'1 exercise note',
		'1 workout description',
		'Supersets on 1 exercise.',
		'The effort (RPE) of 1 set. The set is kept.',
		'The distance of 1 set. The set is kept.',
		'1 set with no reps or time',
		'The weight of 2 timed sets.',
		'The time of 1 set with reps.',
	]) {
		await expect(stays).toContainText(text);
	}
});

test('long groups show 4 exercises until asked, and a fixed one is never hidden', async ({
	page,
}) => {
	const many = Array.from({ length: 7 }, (_, i) =>
		Array.from({ length: 9 - i }, (_, n) =>
			row({ exercise_title: `Odd machine ${i + 1}`, set_index: String(n) }),
		),
	).flat();
	await review(page, [...many, bench()]);
	await expect(rows(page, OWN)).toHaveCount(4);
	// Has the fewest sets, so it goes last.
	await button(page, /^Barbell Bench Press/).tap();
	const dialog = sheet(page, 'Bench Press (Barbell)');
	await dialog.getByRole('button', { name: /^Keep as my own/ }).tap();
	await dialog.getByRole('button', { name: 'Done' }).tap();
	await expect(rows(page, OWN)).toHaveCount(8);
	await expect(button(page, /^Bench Press \(Barbell\)/)).toBeFocused();
	await expect.poll(() => hiddenFocus(page)).toBe('');

	await review(page, many);
	await button(page, 'Show all 7').tap();
	await expect(rows(page, OWN)).toHaveCount(7);
	await expect(button(page, /^Odd machine 5/)).toBeFocused();
	await expect(button(page, 'Show all 7')).toHaveCount(0);
});

test('a failed save adds nothing, keeps the choices and can be tried again', async ({ page }) => {
	await controlWrites(page);
	await review(page, usual);
	await button(page, /^Barbell Squat/).tap();
	const dialog = sheet(page, 'Squat (Barbell)');
	await dialog.getByRole('button', { name: /^Keep as my own/ }).tap();
	await dialog.getByRole('button', { name: 'Done' }).tap();
	await page.evaluate(() => {
		window.writes = 'abort';
	});
	await button(page, 'Import 2 workouts').tap();
	await expect(page.getByRole('alert')).toContainText(
		'Couldn’t save the import. Nothing was added.',
	);
	expect(await saved(page)).toEqual([[], [], []]);
	await expect(rows(page, OWN)).toHaveCount(2);

	// A slow save says so, and a second tap changes nothing.
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await button(page, 'Import 2 workouts').tap();
	await expect(button(page, 'Importing…')).toHaveAttribute('aria-disabled', 'true');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await button(page, 'Importing…').dispatchEvent('click');
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await expect(title(page)).toHaveText('2 workouts added');
	const [workouts, sets, own] = await saved(page);
	expect([workouts.length, sets.length, own.length]).toEqual([2, 4, 2]);
});

test('a newer file wins over an older one that is still being read', async ({ page }) => {
	await page.goto(SCREEN);
	await holdReading(page);
	await pick(page, hevyFile(usual));
	await expect(button(page, 'Choose file')).toHaveCount(0);
	// A picker opened with a double tap can still hand over a file now.
	await page.locator('input[type=file]').setInputFiles({
		...{ name: 'newer.csv', mimeType: 'text/csv' },
		buffer: Buffer.from(hevyFile([sled(day3)])),
	});
	await expect(button(page, 'Import 1 workout')).toBeVisible();
	await read(page);
	await page.waitForTimeout(500);
	await expect(button(page, 'Import 1 workout')).toBeVisible();
	await expect(rows(page, OWN)).toHaveText([/^Sled \(Machine\)/]);
	await expect(group(page, MATCHED)).toHaveCount(0);
});

test('leaving while a file is read or saved is safe', async ({ page }) => {
	const errors: Error[] = [];
	page.on('pageerror', (error) => errors.push(error));
	const leave = async () => {
		await page.getByRole('link', { name: 'Settings' }).first().tap();
		await expect(title(page)).toHaveText('Settings');
	};
	const stillOnSettings = async () => {
		await page.waitForTimeout(500);
		await expect(title(page)).toHaveText('Settings');
		await expect(title(page), 'the screen that was left takes no focus').not.toBeFocused();
	};
	await controlWrites(page);
	await page.goto(SCREEN);
	await holdReading(page);
	await pick(page, hevyFile(usual));
	await leave();
	await read(page);
	await stillOnSettings();
	expect(await saved(page)).toEqual([[], [], []]);

	await page.getByRole('link', { name: /^Import from Hevy/ }).tap();
	await pick(page, hevyFile(usual));
	await expect(title(page)).toHaveText('Check your import');
	await page.evaluate(() => {
		window.writes = 'hold';
	});
	await button(page, 'Import 2 workouts').tap();
	await expect(button(page, 'Importing…')).toBeVisible();
	await leave();
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await stillOnSettings();
	// All of it is there: an import is never left half done.
	const [workouts, sets, own] = await saved(page);
	expect([workouts.length, sets.length, own.length]).toEqual([2, 4, 1]);
	expect(errors).toEqual([]);
});

test('imports with no signal', async ({ page, context }) => {
	await page.goto('/workout');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await expect(title(page)).toBeVisible();
	await context.setOffline(true);
	await importAll(page, usual, 2);
	expect((await saved(page))[0]).toHaveLength(2);
});

test('with an account, a stuck network never holds the import, and it is backed up after', async ({
	page,
	context,
	request,
}) => {
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	await page.goto('/settings/account');
	await page.getByRole('textbox', { name: 'Invite code' }).fill(code);
	await button(page, 'Sign in').tap();
	await expect(page.getByTestId('sync-status')).toContainText('Everything is backed up');

	let asked = 0;
	await context.route('**/api/sync', () => {
		asked++;
	});
	await importAll(page, usual, 2);
	expect(asked, 'it looks for newer data first').toBeGreaterThan(0);
	await expect(page.getByRole('main')).toContainText(
		'Your backup catches up when there is signal.',
	);

	await context.unroute('**/api/sync');
	await page.goto('/settings/account');
	await expect(page.getByTestId('sync-status')).toContainText('Everything is backed up');
	const documents = await owner.saved(id);
	expect(documents.filter(({ data }) => data.id.startsWith('hevy-2026'))).toHaveLength(2);
});

type Phones = Pick<
	PlaywrightTestArgs & PlaywrightWorkerArgs & PlaywrightTestOptions,
	'page' | 'context' | 'browser' | 'request' | 'baseURL'
>;

/** Signs `page` in to an account another phone used first. What it did arrives after `release`. */
async function secondPhone(
	{ page, context, browser, request, baseURL }: Phones,
	onFirst: (first: Page) => Promise<void>,
) {
	const signIn = async (phone: Page, code: string) => {
		await phone.goto('/settings/account');
		await phone.getByRole('textbox', { name: 'Invite code' }).fill(code);
		await button(phone, 'Sign in').tap();
		await expect(button(phone, 'Sign out')).toBeVisible();
	};
	const owner = await ownerApi(request);
	const { id, code } = await owner.invite('Ana');
	const other = await browser.newContext({ ...devices['Pixel 7'], baseURL });
	const first = await other.newPage();
	await signIn(first, code);
	await onFirst(first);
	await first.goto('/settings/account');
	await expect(first.getByTestId('sync-status')).toContainText('Everything is backed up');
	await other.close();

	let release = () => {};
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	await context.route('**/api/sync', async (route) => {
		await released;
		await route.continue().catch(() => {});
	});
	await signIn(page, await owner.newCode(id));
	return release;
}

test('what sync brings during the review is left out, and the choices stay', async ({
	page,
	context,
	browser,
	request,
	baseURL,
}) => {
	const release = await secondPhone({ page, context, browser, request, baseURL }, (first) =>
		importAll(first, usual, 2),
	);
	await review(page, [...usual, sled(day3)]);
	await button(page, /^Sled \(Machine\)/).tap();
	const dialog = sheet(page, 'Sled (Machine)');
	await dialog.getByRole('button', { name: 'Search the library' }).tap();
	await dialog.getByRole('searchbox').fill('leg press');
	await dialog.getByRole('listitem').getByText('Leg Press', { exact: true }).tap();
	await dialog.getByRole('button', { name: 'Done' }).tap();

	// The open sheet is about an exercise that is no longer in any new workout.
	// It was opened and closed before, and still slides out as it was, not empty.
	const squatSheet = sheet(page, 'Squat (Barbell)');
	await button(page, /^Barbell Squat/).tap();
	await squatSheet.getByRole('button', { name: 'Done' }).tap();
	await page.waitForTimeout(400);
	// Chrome doesn't say that the slide ended, other browsers may.
	await page.locator('dialog', { hasText: 'Squat (Barbell)' }).evaluate((dialog) => {
		dialog.dispatchEvent(new TransitionEvent('transitionend', { propertyName: 'transform' }));
	});
	await button(page, /^Barbell Squat/).tap();
	await expect(squatSheet).toBeVisible();
	const slidOut = squatSheet.evaluate(
		(dialog) =>
			new Promise<string | null>((resolve) => {
				const look = () => setTimeout(() => resolve(dialog.textContent), 60);
				dialog.addEventListener('close', look, { once: true });
			}),
	);
	release();
	expect(await slidOut).toContain('Keep as my own exercise');
	await expect(button(page, 'Import 1 workout')).toBeVisible({ timeout: 20_000 });
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(title(page)).toBeFocused();
	await expect(rows(page, MATCHED)).toHaveText([/^Leg Press/]);
});

/** The bench press goes to the person's own exercise, not to the one the app would choose. */
async function importToOwn(first: Page) {
	await first.goto(SCREEN);
	await addDatabase(first);
	await first.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		await db.save({
			customExercises: [
				{
					...{ id: 'mine-1', name: 'My gym press', kind: 'weight', equipment: null },
					...{ primaryMuscles: [], secondaryMuscles: [], notes: '' },
				},
			],
		});
		db.close();
	});
	await review(first, [bench()]);
	await button(first, /^Barbell Bench Press/).tap();
	const dialog = sheet(first, 'Bench Press (Barbell)');
	await dialog.getByRole('button', { name: 'Search the library' }).tap();
	await dialog.getByRole('searchbox').fill('my gym press');
	await dialog.getByRole('listitem').getByText('My gym press', { exact: true }).tap();
	await dialog.getByRole('button', { name: 'Done' }).tap();
	await button(first, 'Import 1 workout').tap();
	await expect(title(first)).toHaveText('1 workout added');
}

/** The sync is on the phone, and the app had time to hear about it. */
async function landed(page: Page) {
	await expect.poll(async () => (await saved(page))[0].length, { timeout: 20_000 }).toBe(1);
	await page.waitForTimeout(500);
}

async function importsToOwn(page: Page) {
	await expect(rows(page, ALREADY_OWN)).toHaveText([/^My gym press/]);
	await expect(group(page, MATCHED)).toHaveCount(0);
	await button(page, 'Import 1 workout').tap();
	await expect(title(page)).toHaveText('1 workout added');
	expect(await exerciseIds(page)).toEqual(['mine-1']);
}

test('what sync brings while the file is read counts in the review', async ({
	page,
	context,
	browser,
	request,
	baseURL,
}) => {
	const release = await secondPhone({ page, context, browser, request, baseURL }, importToOwn);
	await page.goto(SCREEN);
	await holdReading(page);
	await pick(page, hevyFile([bench(), bench(day3)]));
	await expect(button(page, 'Choose file')).toHaveCount(0);
	await expect.soft(title(page), 'also while it reads').toBeFocused();
	release();
	await landed(page);
	await read(page);
	await expect(title(page)).toHaveText('Check your import');
	await importsToOwn(page);
});

test('what sync brings during a save that fails counts in the next try', async ({
	page,
	context,
	browser,
	request,
	baseURL,
}) => {
	await controlWrites(page);
	const release = await secondPhone({ page, context, browser, request, baseURL }, importToOwn);
	await review(page, [bench(), bench(day3)]);
	await expect(rows(page, MATCHED)).toHaveCount(1);
	// The save waits before it writes, so the sync can land first.
	await page.evaluate(() => {
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		const go = new Promise((resolve) => window.addEventListener('go', resolve, { once: true }));
		crypto.subtle.digest = async (...args) => {
			await go;
			return digest(...args);
		};
	});
	await button(page, 'Import 2 workouts').tap();
	release();
	await landed(page);
	await page.evaluate(() => {
		window.writes = 'abort';
		window.dispatchEvent(new Event('go'));
	});
	await expect(page.getByRole('alert')).toContainText('Nothing was added.');
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await importsToOwn(page);
});

test('a refresh that failed is tried again after a save that fails', async ({
	page,
	context,
	browser,
	request,
	baseURL,
}) => {
	await controlWrites(page);
	const release = await secondPhone({ page, context, browser, request, baseURL }, importToOwn);
	await review(page, [bench(), bench(day3)]);
	// What sync brings can't be looked at.
	await page.evaluate(() => {
		const { subtle } = crypto;
		const digest = subtle.digest.bind(subtle);
		subtle.digest = () => Promise.reject(new Error('made up'));
		window.addEventListener('mend', () => {
			subtle.digest = digest;
		});
	});
	release();
	await landed(page);
	await expect(rows(page, MATCHED), 'the refresh failed').toHaveCount(1);
	await page.evaluate(() => {
		window.dispatchEvent(new Event('mend'));
		window.writes = 'abort';
	});
	await button(page, 'Import 2 workouts').tap();
	await expect(page.getByRole('alert')).toContainText('Nothing was added.');
	await page.evaluate(() => {
		window.writes = undefined;
	});
	await importsToOwn(page);
});

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe(colorScheme, () => {
		test.use({ colorScheme, viewport: { width: 360, height: 740 } });

		test('every step fits a small phone and is accessible', async ({ page }) => {
			const long = 'Desenvolvimento'.repeat(6);
			const check = async (step: string) => {
				expect(await tooWide(page), step).toBe('');
				expect((await scan(page)).violations, step).toEqual([]);
			};
			await page.goto(SCREEN);
			await expect(title(page)).toBeVisible();
			await check('start');
			await pick(page, 'no');
			await expect(page.getByRole('alert')).toBeVisible();
			await check('error');
			await review(page, [
				row({ exercise_title: long }),
				bench({ set_type: 'warmup' }),
				...Array.from({ length: 6 }, (_, i) => row({ exercise_title: `Odd machine ${i}` })),
				...usual,
			]);
			await check('review');
			for (let stop = 1; stop <= 14; stop++) {
				await page.keyboard.press('Tab');
				await expect.poll(() => hiddenFocus(page), `Tab ${stop}`).toBe('');
			}
			await button(page, new RegExp(`^${long}`)).tap();
			await expect(sheet(page, long)).toBeVisible();
			await page.waitForTimeout(400);
			await check('sheet');
			await sheet(page, long).getByRole('button', { name: 'Search the library' }).tap();
			await expect(sheet(page, long).getByRole('listitem')).toHaveCount(20);
			await page.waitForTimeout(400);
			await check('search');
			await page.keyboard.press('Escape');
			await button(page, 'Import 2 workouts').tap();
			await expect(title(page)).toHaveText('2 workouts added');
			await check('done');
		});
	});
}

test.describe('in Portuguese', () => {
	test.use({ locale: 'pt-BR' });

	test('the import speaks Portuguese and matches Portuguese names', async ({ page }) => {
		await page.goto('/settings');
		await page.getByRole('link', { name: /^Importar do Hevy/ }).tap();
		await pick(page, hevyFile([squat(), sled()]), 'Escolher arquivo');
		await expect(title(page)).toHaveText('Confira a importação');
		await expect(button(page, /^Agachamento com Barra.*Hevy: Squat \(Barbell\)/)).toBeVisible();
		await button(page, 'Importar 1 treino').tap();
		await expect(title(page)).toHaveText('1 treino adicionado');
	});
});
