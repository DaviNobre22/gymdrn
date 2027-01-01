import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';
import type { Kind, Routine } from '../src/lib/db/types';
import { scan } from './support/accessibility';
import { addDatabase, seedFiveYears } from './support/database';
import { still } from './support/motion';

declare global {
	interface Window {
		letGo?: () => void;
		tapped: Promise<{ answered: number; started: number }>;
	}
}

const OPEN_MS = 1000;
const TAP_MS = 100;
// A whole workout is built: the answer to the tap comes before it.
const STARTED_MS = 500;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer
const DAY = 86_400_000;
const ROUTINE_IDS = [
	...['Barbell_Squat', 'Pullups', 'Plank', 'Dumbbell_Flyes', 'Barbell_Deadlift'],
	'Triceps_Pushdown',
];

type Plan = [exerciseId: string, kind: Kind, ...numbers: (number | null)[]][];
const PUSH: Plan = [
	['Barbell_Squat', 'weight', 8, 6],
	['Pullups', 'reps', 12],
	['Plank', 'time', 90],
];

/** Routines in this order. `daysAgo` adds a finished workout of that name, with 80 kg squats. */
async function addRoutines(
	page: Page,
	all: { id: string; name: string; plan?: Plan; daysAgo?: number }[],
) {
	if (page.url() === 'about:blank') await page.goto('/settings');
	await addDatabase(page);
	const routines = all.map(({ id, name, plan = PUSH }, order) => ({
		...{ id, name, order },
		exercises: plan.map(([exerciseId, kind, ...numbers]) => ({
			exerciseId,
			sets: numbers.map((number) => ({
				...{ kind, weight: null },
				reps: kind === 'time' ? null : number,
				seconds: kind === 'time' ? number : null,
			})),
		})),
	}));
	const past = all.flatMap(({ id, name, daysAgo }) => {
		if (daysAgo === undefined) return [];
		const finishedAt = Date.now() - daysAgo * DAY;
		return {
			workout: {
				...{ id: `past-${id}`, name, startedAt: finishedAt - 3_600_000, finishedAt },
				exerciseIds: ['Barbell_Squat'],
			},
			set: {
				...{ id: `past-${id}-0`, workoutId: `past-${id}`, exerciseId: 'Barbell_Squat', order: 0 },
				...{ kind: 'weight' as const, weight: 80, reps: 5, seconds: null },
				doneAt: finishedAt - 60_000,
			},
		};
	});
	await page.evaluate(
		async ([routines, past]) => {
			const db = await gymdrnDatabase.openDatabase();
			await db.save({
				routines,
				workouts: past.map(({ workout }) => workout),
				sets: past.map(({ set }) => set),
			});
			db.close();
		},
		[routines, past] as const,
	);
}

/** What the phone has. */
async function saved(page: Page) {
	await addDatabase(page);
	return page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const open = await db.openWorkout();
		const result = {
			routines: (await db.list('routines')) as Routine[],
			open,
			sets: open ? await db.setsOf(open.id) : [],
			finished: await db.finishedWorkouts(),
		};
		db.close();
		return result;
	});
}

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => main(page).getByRole('link', { name, exact: true });
const title = (page: Page, name: string) =>
	expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const headings = (page: Page) => main(page).getByRole('heading', { level: 2 });
const field = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('textbox', { name, exact: true });
const press = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
const closed = (page: Page) => expect(page.locator('dialog:visible')).toHaveCount(0);
const row = (page: Page, exercise: string, number: number, text: string) =>
	region(page, exercise).getByRole('button', { name: `Edit set ${number}: ${text}`, exact: true });
const workoutSet = (page: Page, exercise: string, number: number) =>
	region(page, exercise).getByRole('group', { name: `Set ${number}`, exact: true });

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

/** Reads of routines fail while `data-unreadable` is on the page, writes while `data-full` is. */
async function limitDatabase(page: Page) {
	await page.addInitScript(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (...args) {
			const request = put.apply(this, args);
			if (document.documentElement.dataset.full) {
				request.addEventListener('success', () => this.transaction.abort());
			}
			return request;
		};
		const { getAll } = IDBIndex.prototype;
		IDBIndex.prototype.getAll = function (this: IDBIndex, ...args: Parameters<typeof getAll>) {
			if (this.objectStore.name === 'routines' && !localStorage.getItem('readable')) {
				if (localStorage.getItem('unreadable')) throw new DOMException('broken');
			}
			return getAll.apply(this, args);
		} as typeof getAll;
	});
}
const setFull = (page: Page, full: boolean) =>
	page.evaluate((on) => {
		if (on) document.documentElement.dataset.full = 'yes';
		else delete document.documentElement.dataset.full;
	}, full);

/** Presses the first button of that name in the page as soon as it shows: faster than any finger. */
const clickOnceThere = (page: Page, name: string) =>
	page.waitForFunction((name) => {
		const found = [...document.querySelectorAll<HTMLElement>('main button')].find(
			(element) => (element.getAttribute('aria-label') ?? element.textContent?.trim()) === name,
		);
		found?.click();
		return Boolean(found);
	}, name);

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
					const store = db
						.transaction(['sets', 'workouts', 'routines'], 'readwrite')
						.objectStore('sets');
					let held = true;
					window.letGo = () => {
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
		await other.evaluate(() => window.letGo?.());
		await other.close();
	};
}

test('a routine is made from scratch, and starts with one tap', async ({ page }) => {
	await page.goto('/workout');
	await expect(button(page, 'Start workout')).toBeVisible();
	await link(page, 'New routine').tap();
	await title(page, 'New routine');
	const name = page.getByRole('textbox', { name: 'Name', exact: true });
	await expect(name).toBeFocused();
	await button(page, 'Continue').tap();
	await expect(page.getByRole('alert')).toHaveText('Give the routine a name.');
	await expect(name).toBeFocused();
	await name.fill('  Push A ');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await page.keyboard.press('Enter');

	await title(page, 'Push A');
	await expect(main(page)).toContainText('No exercises yet.');
	for (const exercise of ['Barbell Squat', 'Plank']) {
		await link(page, 'Add exercise').tap();
		await page.getByRole('searchbox').fill(exercise);
		await main(page).getByRole('listitem').getByText(exercise, { exact: true }).tap();
		await title(page, 'Push A');
		await expect(region(page, exercise)).toBeInViewport();
	}
	// Set by set, a new one like the one above.
	await row(page, 'Barbell Squat', 1, 'Like last time').tap();
	await expect(page.getByRole('dialog', { name: 'Set 1 · Barbell Squat' })).toContainText(
		'Leave a number empty to use last time’s.',
	);
	await field(page, 'Reps').fill('eight');
	await press(page, 'Save');
	await expect(field(page, 'Reps')).toBeFocused();
	await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
	await field(page, 'Reps').fill('8');
	await press(page, 'Save');
	await closed(page);
	await expect(row(page, 'Barbell Squat', 1, 'Last weight × 8')).toBeFocused();
	await region(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	await row(page, 'Barbell Squat', 2, 'Last weight × 8').tap();
	await field(page, 'Weight (kg)').fill('82,5');
	await field(page, 'Reps').fill('');
	await press(page, 'Save');
	await expect(row(page, 'Barbell Squat', 2, '82.5 kg × last reps')).toBeVisible();
	await row(page, 'Plank', 1, 'Like last time').tap();
	await field(page, 'Minutes').fill('1');
	await field(page, 'Seconds').fill('30');
	await press(page, 'Save');
	await expect(row(page, 'Plank', 1, '1:30')).toBeVisible();
	await expect(main(page)).toContainText('2 exercises · 3 sets');

	await page.reload();
	await expect(row(page, 'Barbell Squat', 2, '82.5 kg × last reps')).toBeVisible();
	await button(page, 'Save routine').tap();
	await title(page, 'Workout');
	await expect(main(page)).toContainText('2 exercises · 3 sets');
	await button(page, 'Start Push A').tap();
	await expect(region(page, 'Barbell Squat')).toBeVisible();
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Plank']);
	const first = workoutSet(page, 'Barbell Squat', 1);
	await expect(first.getByRole('textbox', { name: 'Reps' })).toHaveValue('8');
	await expect(first.getByRole('textbox', { name: 'Weight (kg)' })).toHaveValue('');
	await expect(
		workoutSet(page, 'Barbell Squat', 2).getByRole('textbox', { name: 'Weight (kg)' }),
	).toHaveValue('82.5');
	const { open, sets } = await saved(page);
	expect(open?.name).toBe('Push A');
	expect(sets.map(({ doneAt }) => doneAt)).toEqual([null, null, null]);
});

test('a finished workout is saved as a routine, right away or from history', async ({ page }) => {
	await page.goto('/workout');
	await button(page, 'Start workout').tap();
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox').fill('Barbell Squat');
	await main(page).getByRole('listitem').getByText('Barbell Squat', { exact: true }).tap();
	const set = workoutSet(page, 'Barbell Squat', 1);
	await set.getByRole('textbox', { name: 'Weight (kg)' }).fill('80');
	await set.getByRole('textbox', { name: 'Reps' }).fill('8');
	await set.getByRole('button', { name: 'Done', exact: true }).tap();
	await expect(set.getByRole('button', { name: 'Done', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true',
	);
	await button(page, 'Finish').tap();
	await field(page, 'Name (optional)').fill('Legs');
	await press(page, 'Finish workout');
	await expect(page.getByRole('status')).toContainText('Workout saved.');
	// Taps are ignored right after finishing: a second one was meant for the sheet.
	await page.waitForTimeout(500);
	await link(page, 'Save as routine').tap();
	await title(page, 'New routine');
	await expect(main(page)).toContainText('1 exercise · 1 set');
	await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Legs');
	await button(page, 'Save routine').tap();
	await title(page, 'Legs');
	await expect(row(page, 'Barbell Squat', 1, '80 kg × 8')).toBeVisible();

	// The weight is the routine's, also after lifting more.
	await button(page, 'Start Legs').tap();
	const again = workoutSet(page, 'Barbell Squat', 1);
	await expect(again.getByRole('textbox', { name: 'Weight (kg)' })).toHaveValue('80');
	await again.getByRole('textbox', { name: 'Weight (kg)' }).fill('85');
	// Nor right after starting.
	await page.waitForTimeout(500);
	await again.getByRole('button', { name: 'Done', exact: true }).tap();
	await expect(again.getByRole('button', { name: 'Done', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true',
	);
	await button(page, 'Finish').tap();
	await expect(field(page, 'Name (optional)')).toHaveValue('Legs');
	await press(page, 'Finish workout');
	await expect(page.getByRole('status')).toContainText('Workout saved.');
	// There is one of that name already.
	await expect(button(page, 'Start Legs')).toBeVisible();
	await expect(link(page, 'Save as routine')).toHaveCount(0);
	await page.waitForTimeout(500);
	await button(page, 'Start Legs').tap();
	await expect(
		workoutSet(page, 'Barbell Squat', 1).getByRole('textbox', { name: 'Weight (kg)' }),
	).toHaveValue('80');

	const { finished } = await saved(page);
	await page.goto(`/history/${finished.at(-1)?.id}`);
	await button(page, 'Workout options').tap();
	await press(page, 'Save as routine');
	await title(page, 'New routine');
	await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Legs B');
	await button(page, 'Save routine').tap();
	await title(page, 'Legs B');
	// From the older workout, not from the last one, which had 85.
	await expect(row(page, 'Barbell Squat', 1, '80 kg × 8')).toBeVisible();
	// One is already under way.
	await expect(button(page, 'Start Legs B')).toHaveCount(0);
	await expect(link(page, 'Go to your workout')).toBeVisible();
	// Nothing done to a routine reaches the workout it came from.
	await region(page, 'Barbell Squat')
		.getByRole('button', { name: 'Options for Barbell Squat' })
		.tap();
	await press(page, 'Remove exercise');
	await expect(region(page, 'Barbell Squat')).toHaveCount(0);
	await page.goto(`/history/${finished.at(-1)?.id}`);
	await expect(button(page, 'Edit set 1: 80 kg × 8')).toBeVisible();
});

test('the start screen offers the next routine first, and every one starts with one tap', async ({
	page,
}) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A', daysAgo: 5 },
		{ id: 'pull', name: 'Pull A', daysAgo: 2 },
		{ id: 'legs', name: 'Legs', plan: [['Barbell_Squat', 'weight', 5]] },
	]);
	await page.goto('/workout');
	const next = region(page, 'Next in your rotation');
	await expect(next.getByRole('link', { name: 'Legs', exact: true })).toBeVisible();
	await expect(next).toContainText('1 exercise · 1 set');
	await expect(next).not.toContainText('Last done');
	const others = region(page, 'Other routines');
	await expect(others.getByRole('listitem')).toHaveCount(2);
	await expect(others.getByRole('listitem').nth(0)).toContainText('Push A');
	await expect(others.getByRole('listitem').nth(0)).toContainText('Last done');
	await expect(others.getByRole('listitem').nth(1)).toContainText('Pull A');
	await expect(button(page, 'Start empty workout')).toBeVisible();
	await expect(button(page, 'Start workout')).toHaveCount(0);
	await button(page, 'Start Pull A').tap();
	await expect(region(page, 'Barbell Squat')).toBeVisible();
	expect((await saved(page)).open?.name).toBe('Pull A');
	await expect(
		workoutSet(page, 'Barbell Squat', 1).getByRole('textbox', { name: 'Weight (kg)' }),
	).toHaveAttribute('placeholder', '80');
});

/** Where something is on the screen, scrolled or not. */
async function place(target: Locator) {
	await expect(target).toBeVisible();
	await still(target.page());
	const box = await target.boundingBox();
	if (!box) throw new Error(`Not on the screen: ${target}`);
	return { ...box, right: box.x + box.width, bottom: box.y + box.height };
}

test('with routines, the next one comes first, then two big buttons, then the others', async ({
	page,
}) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/workout');
	await expect(link(page, 'New routine')).toBeVisible();
	await expect(link(page, 'Change order')).toHaveCount(0);
	await addRoutines(page, [
		{ id: 'pull', name: 'Pull A' },
		{ id: 'legs', name: 'Legs' },
	]);
	await page.goto('/workout');
	const others = region(page, 'Other routines');
	await expect(others).toBeVisible();
	const next = await place(region(page, 'Next in your rotation'));
	const make = await place(link(page, 'New routine'));
	const empty = await place(button(page, 'Start empty workout'));
	expect(make.y).toBeGreaterThan(next.bottom);
	// Side by side, the same size, and together as wide as the card above.
	expect(make.height).toBeGreaterThanOrEqual(96);
	expect([empty.y, empty.height]).toEqual([make.y, make.height]);
	expect(Math.abs(empty.width - make.width)).toBeLessThanOrEqual(1);
	expect(empty.x).toBeGreaterThan(make.right);
	expect(Math.abs(make.x - next.x)).toBeLessThanOrEqual(1);
	expect(Math.abs(empty.right - next.right)).toBeLessThanOrEqual(1);
	expect((await place(others)).y).toBeGreaterThan(make.bottom);
	// On the line of the heading.
	const heading = await place(others.getByRole('heading'));
	const order = await place(others.getByRole('link', { name: 'Change order', exact: true }));
	expect(Math.abs(heading.y + heading.height / 2 - (order.y + order.height / 2))).toBeLessThan(2);
	expect(order.x).toBeGreaterThan(heading.right);
	// It has an edge you can see, and that ends where the card below it ends.
	expect(Math.abs(order.right - next.right)).toBeLessThanOrEqual(1);
	await button(page, 'Start empty workout').tap();
	await expect(button(page, 'Finish')).toBeVisible();
});

test('with no routines, making the first one is the main thing to do', async ({ page }) => {
	await page.goto('/workout');
	const card = region(page, 'Make your first routine');
	await expect(card).toContainText('Pick the exercises once, then start with one tap.');
	const make = card.getByRole('link', { name: 'New routine', exact: true });
	const start = button(page, 'Start workout');
	await expect(start).toBeVisible();
	const color = (target: Locator) =>
		target.evaluate((element) => getComputedStyle(element).backgroundColor);
	// The light one is the one main button of a screen.
	expect(await color(make)).not.toBe(await color(start));
	expect(await color(make)).toBe(
		await page.evaluate(() => {
			const probe = document.body.appendChild(document.createElement('i'));
			probe.style.backgroundColor = 'var(--color-primary)';
			const { backgroundColor } = getComputedStyle(probe);
			probe.remove();
			return backgroundColor;
		}),
	);
	expect((await place(start)).y).toBeGreaterThan((await place(card)).bottom);
	await make.tap();
	await title(page, 'New routine');
});

test('the shape shown while the routines load is where they will be', async ({ page, context }) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A' },
		{ id: 'pull', name: 'Pull A' },
	]);
	const slow = await context.newPage();
	// The answer with the routines never comes.
	await slow.addInitScript(() => {
		for (const { prototype } of [IDBObjectStore, IDBIndex]) {
			const { getAll } = prototype;
			prototype.getAll = function (this: IDBObjectStore & IDBIndex, ...args: []) {
				const request = getAll.apply(this, args);
				if ((this.objectStore ?? this).name === 'routines') {
					request.addEventListener('success', (event) => event.stopImmediatePropagation());
				}
				return request;
			};
		}
	});
	await slow.goto('/workout');
	const shapes = slow.locator('[data-skeleton] .grid > *');
	await expect(shapes).toHaveCount(2);
	const before = await place(shapes.first());
	await page.bringToFront();
	await page.goto('/workout');
	const after = await place(link(page, 'New routine'));
	for (const side of ['x', 'y', 'width', 'height'] as const) {
		expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
	}
});

test('an exercise moved off the screen comes back clear of the status bar', async ({
	page,
	context,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const cdp = await context.newCDPSession(page);
	const insets = { top: 59, bottom: 34 };
	await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/routines/push');
	const plank = button(page, 'Options for Plank');
	await expect(plank).toBeVisible();
	await plank.evaluate((element) => {
		// Safari doesn't keep a moved element in place by itself.
		document.documentElement.style.overflowAnchor = 'none';
		document.body.style.minHeight = '3000px';
		scrollTo(0, element.getBoundingClientRect().top + scrollY - 70);
	});
	await plank.tap();
	await press(page, 'Move up');
	await expect(plank).toBeFocused();
	await expect.poll(async () => Math.round((await plank.boundingBox())?.y ?? 0)).toBe(59 + 8);
});

test('exercises are moved, removed and brought back without dragging', async ({ page }) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/routines/push');
	const options = (name: string) => button(page, `Options for ${name}`);
	await options('Plank').tap();
	await expect(page.getByRole('dialog').getByRole('button', { name: 'Move down' })).toBeDisabled();
	await press(page, 'Move up');
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Plank', 'Pullups']);
	await expect(options('Plank')).toBeFocused();
	await options('Barbell Squat').tap();
	await press(page, 'Remove exercise');
	await expect(headings(page)).toHaveText(['Plank', 'Pullups']);
	await expect(page.getByRole('status')).toHaveText('Removed Barbell Squat.');
	await expect(button(page, 'Undo')).toBeFocused();
	await button(page, 'Undo').tap();
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Plank', 'Pullups']);
	await expect(options('Barbell Squat')).toBeFocused();
	await row(page, 'Barbell Squat', 1, 'Last weight × 8').tap();
	await press(page, 'Remove set');
	await expect(row(page, 'Barbell Squat', 1, 'Last weight × 6')).toBeVisible();
	await button(page, 'Undo').tap();
	await expect(row(page, 'Barbell Squat', 1, 'Last weight × 8')).toBeFocused();
	await page.reload();
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Plank', 'Pullups']);
	await expect(row(page, 'Barbell Squat', 2, 'Last weight × 6')).toBeVisible();
});

test('routines change order, and can be renamed and deleted', async ({ page }) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A', daysAgo: 1 },
		{ id: 'pull', name: 'Pull A' },
		{ id: 'legs', name: 'Legs' },
	]);
	await page.goto('/workout');
	await link(page, 'Change order').tap();
	await title(page, 'Your routines');
	const names = main(page).getByRole('listitem').getByRole('link');
	await expect(names).toHaveText([/Push A/, /Pull A/, /Legs/]);
	await button(page, 'Move Legs up').tap();
	await expect(names).toHaveText([/Push A/, /Legs/, /Pull A/]);
	await expect(button(page, 'Move Legs up')).toBeFocused();
	await button(page, 'Move Legs up').tap();
	await expect(names).toHaveText([/Legs/, /Push A/, /Pull A/]);
	await expect(button(page, 'Move Legs up')).toHaveAttribute('aria-disabled', 'true');
	await expect(button(page, 'Move Legs up')).toBeFocused();
	await page.reload();
	await expect(names).toHaveText([/Legs/, /Push A/, /Pull A/]);
	// The row that goes down is the one the page takes out and puts back.
	await button(page, 'Move Legs down').tap();
	await expect(names).toHaveText([/Push A/, /Legs/, /Pull A/]);
	await expect(button(page, 'Move Legs down')).toBeFocused();
	await button(page, 'Move Legs down').tap();
	await expect(names).toHaveText([/Push A/, /Pull A/, /Legs/]);
	await expect(button(page, 'Move Legs down')).toHaveAttribute('aria-disabled', 'true');
	await expect(button(page, 'Move Legs down')).toBeFocused();
	// Two quick taps are two moves.
	await button(page, 'Move Legs up').evaluate((element: HTMLElement) => {
		element.click();
		element.click();
	});
	await expect(names).toHaveText([/Legs/, /Push A/, /Pull A/]);
	await names.nth(0).tap();
	await title(page, 'Legs');

	await button(page, 'Routine options').tap();
	await field(page, 'Name').fill('  ');
	await press(page, 'Save');
	await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('Give the routine a name.');
	await field(page, 'Name').fill('Leg day');
	await press(page, 'Save');
	await closed(page);
	await title(page, 'Leg day');
	await button(page, 'Routine options').tap();
	await press(page, 'Delete routine');
	const question = page.getByRole('dialog', { name: 'Delete this routine?' });
	await expect(question).toContainText('Your past workouts stay.');
	await press(page, 'Keep it');
	await closed(page);
	await button(page, 'Routine options').tap();
	await press(page, 'Delete routine');
	await press(page, 'Yes, delete it');
	await title(page, 'Workout');
	await expect(page.getByRole('status')).toHaveText('Routine deleted.');
	await expect(button(page, 'Start Pull A')).toBeVisible();
	await expect(main(page)).not.toContainText('Leg day');
	const { finished, routines } = await saved(page);
	expect(finished).toHaveLength(1);
	expect(routines.map(({ name }) => name)).toEqual(['Push A', 'Pull A']);
	await page.goto('/routines/legs');
	await expect(page.getByText('This routine is no longer here.')).toBeVisible();
});

test('an exercise that does not exist yet is created and goes into the routine', async ({
	page,
}) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/routines/push/add');
	await page.getByRole('searchbox').fill('Sled zzz');
	await link(page, 'Create “Sled zzz”').tap();
	await page.getByRole('button', { name: 'Save' }).tap();
	await title(page, 'Push A');
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Pullups', 'Plank', 'Sled zzz']);
	expect((await saved(page)).open).toBeUndefined();
	// One that is there already is only shown.
	await link(page, 'Add exercise').tap();
	await page.getByRole('searchbox').fill('Pullups');
	await main(page).getByRole('listitem').getByText('Pullups', { exact: true }).tap();
	await expect(headings(page)).toHaveCount(4);
	await expect(region(page, 'Pullups')).toBeInViewport();
	await expect(region(page, 'Pullups').getByRole('heading')).toBeFocused();
});

test('a double tap on Start never logs a set, wherever the button was', async ({ page }) => {
	for (const width of [360, 412]) {
		await page.setViewportSize({ width, height: 740 });
		await addRoutines(page, [
			{ id: 'a', name: 'Push A', daysAgo: 1 },
			{ id: 'b', name: 'Pull A' },
			{ id: 'c', name: 'Legs' },
		]);
		for (const name of ['Push A', 'Pull A', 'Legs']) {
			await page.goto('/workout');
			const box = await button(page, `Start ${name}`).boundingBox();
			if (!box) throw new Error('No button');
			const [x, y] = [box.x + box.width - 8, box.y + box.height / 2];
			await page.touchscreen.tap(x, y);
			await expect(region(page, 'Barbell Squat')).toBeVisible();
			await page.touchscreen.tap(x, y);
			// Longer than the guard.
			await page.waitForTimeout(500);
			await expect(page.locator('dialog:visible')).toHaveCount(0);
			const { sets } = await saved(page);
			expect(sets).toHaveLength(4);
			expect(sets.every(({ doneAt }) => doneAt === null)).toBe(true);
			// And after that it works as always.
			await workoutSet(page, 'Pullups', 1).getByRole('button', { name: 'Done', exact: true }).tap();
			await expect
				.poll(async () => (await saved(page)).sets.filter((s) => s.doneAt).length)
				.toBe(1);
			await page.evaluate(async () => {
				const db = await gymdrnDatabase.openDatabase();
				const open = await db.openWorkout();
				if (open) await db.save({}, { workouts: [open.id] });
				db.close();
			});
		}
	}
});

test('a double tap on Start in the routine itself never logs a set', async ({ page }) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A', daysAgo: 1 }]);
	await page.goto('/routines/push');
	const box = await button(page, 'Start Push A').boundingBox();
	if (!box) throw new Error('No button');
	await button(page, 'Start Push A').tap();
	await expect(region(page, 'Now')).toBeVisible();
	// All the way down, wherever the first check is.
	const check = await workoutSet(page, 'Barbell Squat', 1)
		.getByRole('button', { name: 'Done', exact: true })
		.boundingBox();
	if (!check) throw new Error('No check');
	await page.touchscreen.tap(check.x + check.width / 2, check.y + check.height / 2);
	await page.waitForTimeout(500);
	expect((await saved(page)).sets.every(({ doneAt }) => doneAt === null)).toBe(true);
});

test('a quick tap after leaving a workout starts nothing, and the first Start gets the focus', async ({
	page,
}) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	for (const how of ['discard', 'finish']) {
		await page.goto('/workout');
		await button(page, 'Start Push A').tap();
		await expect(region(page, 'Barbell Squat')).toBeVisible();
		await page.waitForTimeout(500);
		if (how === 'finish') {
			await workoutSet(page, 'Pullups', 1).getByRole('button', { name: 'Done', exact: true }).tap();
			await expect
				.poll(async () => (await saved(page)).sets.filter((s) => s.doneAt).length)
				.toBe(1);
		}
		await button(page, 'Finish').tap();
		if (how === 'discard') {
			await press(page, 'Discard workout');
			await expect(page.getByRole('dialog', { name: 'Discard this workout?' })).toBeVisible();
		}
		const tapped = clickOnceThere(page, 'Start Push A');
		await press(page, how === 'finish' ? 'Finish workout' : 'Yes, discard it');
		await tapped;
		await expect(button(page, 'Start Push A')).toBeFocused();
		await page.waitForTimeout(500);
		await expect(button(page, 'Start Push A')).toBeVisible();
		expect((await saved(page)).open).toBeUndefined();
	}
});

test('coming back from a routine to a workout under way ignores no tap', async ({ page }) => {
	// Done before, so its weight is known and one tap marks it done.
	await addRoutines(page, [{ id: 'push', name: 'Push A', daysAgo: 1 }]);
	await page.goto('/workout');
	await button(page, 'Start Push A').tap();
	await expect(region(page, 'Barbell Squat')).toBeVisible();
	await page.goto('/routines/push');
	const tapped = clickOnceThere(page, 'Done');
	await link(page, 'Go to your workout').tap();
	await tapped;
	await expect.poll(async () => (await saved(page)).sets.filter((s) => s.doneAt).length).toBe(1);
});

test('a start that failed is not told again elsewhere, and a deleted routine goes away', async ({
	page,
}) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A' },
		{ id: 'pull', name: 'Pull A' },
	]);
	await limitDatabase(page);
	await page.goto('/routines/push');
	await setFull(page, true);
	await button(page, 'Start Push A').tap();
	await expect(main(page).getByRole('alert')).toHaveText('Couldn’t start a workout. Try again.');
	await setFull(page, false);
	await link(page, 'Workout').tap();
	// Only on the start screen: the one before has the same Start.
	await expect(button(page, 'Start empty workout')).toBeVisible();
	await expect(main(page).getByRole('alert')).toHaveCount(0);

	await addDatabase(page);
	await page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		await db.save({}, { routines: ['push'] });
		db.close();
	});
	await button(page, 'Start Push A').tap();
	await expect(main(page).getByRole('alert')).toHaveText('Couldn’t start a workout. Try again.');
	await expect(button(page, 'Start Push A')).toHaveCount(0);
	await button(page, 'Start Pull A').tap();
	await expect(region(page, 'Barbell Squat')).toBeVisible();
});

test('starting says it is under way, and a failed start can be tried again', async ({
	page,
	context,
}) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await limitDatabase(page);
	await page.goto('/workout');
	await setFull(page, true);
	await button(page, 'Start Push A').tap();
	await expect(page.getByRole('alert')).toHaveText('Couldn’t start a workout. Try again.');
	await expect(button(page, 'Start Push A')).toBeVisible();
	expect((await saved(page)).open).toBeUndefined();
	await setFull(page, false);
	const release = await holdDatabase(context);
	await page.bringToFront();
	await button(page, 'Start Push A').tap();
	await expect(main(page)).toContainText('Starting…');
	await release();
	await expect(region(page, 'Barbell Squat')).toBeVisible();
	expect((await saved(page)).sets).toHaveLength(4);
});

test('the two big buttons change colour while pressed, also with less motion', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/workout');
	for (const target of [link(page, 'New routine'), button(page, 'Start empty workout')]) {
		const { x, y, width, height } = await place(target);
		const color = () => target.evaluate((element) => getComputedStyle(element).backgroundColor);
		const before = await color();
		await page.mouse.move(x + width / 2, y + height / 2);
		await page.mouse.down();
		await expect.poll(color).not.toBe(before);
		// Let go elsewhere, so that nothing opens.
		await page.mouse.move(2, 2);
		await page.mouse.up();
		await expect.poll(color).toBe(before);
	}
	await title(page, 'Workout');
});

test('nothing moves while an empty workout is starting', async ({ page, context }) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A' },
		{ id: 'pull', name: 'Pull A' },
	]);
	await page.goto('/workout');
	const others = region(page, 'Other routines');
	const before = await place(others);
	const release = await holdDatabase(context);
	await page.bringToFront();
	await button(page, 'Start empty workout').tap();
	await expect(button(page, 'Starting…')).toBeVisible();
	expect((await place(others)).y).toBe(before.y);
	await release();
	await expect(button(page, 'Finish')).toBeVisible();
});

test('the focus stays on what it was on when routines come and go on another phone', async ({
	page,
}) => {
	await page.goto('/workout');
	const arrive = () => page.evaluate(() => dispatchEvent(new Event('gymdrn:received')));
	const add = () => addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	const remove = () =>
		page.evaluate(async () => {
			const db = await gymdrnDatabase.openDatabase();
			await db.save({}, { routines: ['push'] });
			db.close();
		});
	const make = link(page, 'New routine');
	const start = button(page, 'Start workout');
	const startEmpty = button(page, 'Start empty workout');
	// The same action, not the first button: Enter must never start something else.
	for (const [none, some] of [
		[start, startEmpty],
		[make, make],
	] as const) {
		await expect(start).toBeVisible();
		await none.focus();
		await add();
		await arrive();
		await expect(startEmpty).toBeVisible();
		await expect(some).toBeFocused();
		await remove();
		await arrive();
		await expect(start).toBeVisible();
		await expect(none).toBeFocused();
	}
	// Anywhere else it is left alone.
	const history = main(page).getByRole('link', { name: 'History', exact: true });
	await history.focus();
	await add();
	await arrive();
	await expect(startEmpty).toBeVisible();
	await expect(history).toBeFocused();
});

test('a change that could not be saved says so, and works again', async ({ page }) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A', daysAgo: 1 },
		{ id: 'pull', name: 'Pull A' },
	]);
	await limitDatabase(page);
	const failed = 'Couldn’t save. Nothing was lost: try again.';
	await page.goto('/routines/push');
	await expect(headings(page)).toHaveCount(3);
	await setFull(page, true);
	await row(page, 'Barbell Squat', 1, 'Last weight × 8').tap();
	await field(page, 'Reps').fill('10');
	await press(page, 'Save');
	await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(failed);
	await expect(field(page, 'Reps')).toHaveValue('10');
	await page.keyboard.press('Escape');
	await closed(page);
	await region(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	await expect(main(page).getByRole('alert')).toContainText(failed);
	await expect(
		region(page, 'Barbell Squat').getByRole('button', { name: /^Edit set/ }),
	).toHaveCount(2);
	await setFull(page, false);
	await region(page, 'Barbell Squat').getByRole('button', { name: 'Add set' }).tap();
	await expect(row(page, 'Barbell Squat', 3, 'Last weight × 6')).toBeVisible();
	await expect(main(page).getByRole('alert')).toHaveCount(0);

	await page.goto('/routines');
	await expect(button(page, 'Move Pull A up')).toBeVisible();
	await setFull(page, true);
	await button(page, 'Move Pull A up').tap();
	await expect(main(page).getByRole('alert')).toContainText(failed);
	await expect(main(page).getByRole('listitem').first()).toContainText('Push A');
	await setFull(page, false);
	await button(page, 'Move Pull A up').tap();
	await expect(main(page).getByRole('listitem').first()).toContainText('Pull A');
	await expect(main(page).getByRole('alert')).toHaveCount(0);

	await page.goto('/routines/new?from=past-push');
	const name = page.getByRole('textbox', { name: 'Name', exact: true });
	await expect(name).toHaveValue('Push A');
	await setFull(page, true);
	await name.fill('Legs');
	await button(page, 'Save routine').tap();
	await expect(page.getByRole('alert')).toHaveText(failed);
	await expect(name).toHaveValue('Legs');
	await setFull(page, false);
	await button(page, 'Save routine').tap();
	await title(page, 'Legs');
	expect((await saved(page)).routines).toHaveLength(3);
});

test('a routine changed in another window is shown as it is now', async ({ page, context }) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/routines/push');
	await expect(headings(page)).toHaveCount(3);
	const other = await context.newPage();
	await other.goto('/routines/push');
	await button(other, 'Options for Plank').tap();
	await press(other, 'Remove exercise');
	await expect(headings(other)).toHaveCount(2);
	await page.bringToFront();
	await region(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await expect(main(page).getByRole('alert')).toContainText(
		'This routine was changed in another window or phone. Check your last change.',
	);
	await expect(headings(page)).toHaveText(['Barbell Squat', 'Pullups']);
	await button(page, 'Dismiss').tap();
	await expect(main(page).getByRole('alert')).toHaveCount(0);
});

test('routines that can not be read never stand in the way of a workout', async ({ page }) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await limitDatabase(page);
	await page.evaluate(() => localStorage.setItem('unreadable', 'yes'));
	await page.goto('/workout');
	await expect(main(page).getByRole('alert')).toContainText('Couldn’t open your routines.');
	await expect(button(page, 'Start workout')).toBeVisible();
	await page.evaluate(() => localStorage.setItem('readable', 'yes'));
	await button(page, 'Try again').tap();
	await expect(button(page, 'Start Push A')).toBeVisible();
	await expect(main(page).getByRole('alert')).toHaveCount(0);
	await page.evaluate(() => localStorage.removeItem('readable'));
	await page.goto('/routines');
	await expect(main(page).getByRole('alert')).toContainText('Couldn’t open your routines.');
	await page.evaluate(() => localStorage.setItem('readable', 'yes'));
	await button(page, 'Try again').tap();
	await expect(main(page).getByRole('listitem')).toHaveCount(1);
});

test('every routine screen says when it is empty, missing or can not be opened', async ({
	page,
}) => {
	await page.goto('/routines');
	await expect(main(page)).toContainText('No routines yet.');
	await expect(link(page, 'New routine')).toBeVisible();
	for (const where of ['/routines/none', '/routines/none/add']) {
		await page.goto(where);
		await expect(main(page)).toContainText('This routine is no longer here.');
		await expect(link(page, 'Go to workout')).toBeVisible();
	}
	await page.goto('/routines/new?from=none');
	await expect(main(page)).toContainText('This workout is no longer here.');
	await breakDatabase(page);
	for (const where of ['/routines/none', '/routines/none/add', '/routines/new?from=none']) {
		await page.goto(where);
		await expect(main(page).getByRole('alert')).toContainText('Couldn’t open this');
		await page.evaluate(() => {
			document.documentElement.dataset.repaired = 'yes';
		});
		await button(page, 'Try again').tap();
		await expect(main(page)).toContainText('is no longer here.');
	}
});

test('while the phone is slow, the shape of what is coming shows', async ({ page, context }) => {
	await addRoutines(page, [
		{ id: 'push', name: 'Push A' },
		{ id: 'pull', name: 'Pull A' },
	]);
	const screens = [
		['/', button(page, 'Start Push A')],
		['/workout', button(page, 'Start Push A')],
		['/routines', button(page, 'Move Pull A up')],
		['/routines/push', button(page, 'Start Push A')],
	] as const;
	for (const [where, ready] of screens) {
		const release = await holdDatabase(context);
		await page.bringToFront();
		await page.goto(where);
		await expect(page.locator('[data-skeleton]')).toBeVisible();
		await expect(ready).toHaveCount(0);
		// Nothing that would move under the finger once the routines are there.
		await expect(button(page, 'Start workout')).toHaveCount(0);
		await release();
		await expect(ready).toBeVisible();
		await expect(page.locator('[data-skeleton]')).toHaveCount(0);
	}
});

test('routines work with no signal', async ({ page, context }) => {
	await page.goto('/workout');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);
	await page.reload();
	await link(page, 'Push A').tap();
	await title(page, 'Push A');
	await region(page, 'Pullups').getByRole('button', { name: 'Add set' }).tap();
	await expect(row(page, 'Pullups', 2, '12 reps')).toBeVisible();
	await button(page, 'Start Push A').tap();
	await expect(region(page, 'Pullups').getByRole('group', { name: /^Set \d+$/ })).toHaveCount(2);
	await page.reload();
	await expect(region(page, 'Pullups').getByRole('group', { name: /^Set \d+$/ })).toHaveCount(2);
});

test('a first visit that loses its signal can still start a routine', async ({ page }) => {
	await addRoutines(page, [{ id: 'push', name: 'Push A' }]);
	await page.goto('/workout');
	await expect(button(page, 'Start Push A')).toBeVisible();
	const later: string[] = [];
	page.on('request', (request) => {
		if (/\.js$/.test(request.url())) later.push(request.url());
	});
	await page.waitForLoadState('networkidle');
	later.length = 0;
	await button(page, 'Start Push A').tap();
	await expect(region(page, 'Barbell Squat')).toBeVisible();
	await expect(page.getByRole('region', { name: 'Now' })).toBeVisible();
	// Not even the names of the exercises: they came with the routines.
	expect(later).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
	for (const locale of ['en-US', 'pt-BR']) {
		test.describe(`in ${locale}, ${colorScheme}`, () => {
			test.use({ locale, colorScheme, viewport: { width: 360, height: 740 } });

			test('the routine screens fit a small phone and are accessible', async ({ page }) => {
				const long = 'Superior completo com foco em ombros e costas A';
				await addRoutines(page, [
					{ id: 'push', name: long, daysAgo: 1 },
					{ id: 'pull', name: 'Pull A', daysAgo: 3 },
					{ id: 'legs', name: `${long}ntidisestablishmentarianism`.replaceAll(' ', '') },
				]);
				const start = page.getByRole('button', { name: /^(Start|Começar) / });
				const check = async (where: string) => {
					const { violations } = await scan(page);
					const found = violations.map(({ id, nodes }) => `${where} ${id}: ${nodes[0]?.html}`);
					expect(found).toEqual([]);
					const overflow = await page.evaluate(
						() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
					);
					expect(overflow, where).toBe(0);
					for (const target of await main(page).locator('a, button, input').all()) {
						const box = await target.boundingBox();
						if (!box) continue; // In a closed sheet.
						const html = await target.evaluate((element) => element.outerHTML);
						expect(box.height, html).toBeGreaterThanOrEqual(44);
						expect(box.width, html).toBeGreaterThanOrEqual(44);
						expect(box.x + box.width, html).toBeLessThanOrEqual(360);
					}
				};
				await page.goto('/workout');
				await expect(start).toHaveCount(4);
				await check('start');
				await page.goto('/routines');
				await expect(main(page).getByRole('listitem')).toHaveCount(3);
				await check('order');
				await page.goto('/routines/new');
				await expect(page.getByRole('textbox')).toBeVisible();
				await check('new');
				await page.goto('/routines/push');
				await expect(headings(page)).toHaveCount(3);
				await check('routine');
				if (locale === 'pt-BR') {
					await expect(main(page)).toContainText('3 exercícios · 4 séries');
					await expect(main(page)).toContainText('Última carga × 8');
				}
				await main(page)
					.getByRole('button', { name: /^(Edit set|Editar série) 1/ })
					.first()
					.tap();
				await expect(page.getByRole('dialog')).toBeVisible();
				await check('set');
				await page.keyboard.press('Escape');
				await closed(page);
				await page.getByRole('button', { name: /^(Routine options|Opções da rotina)$/ }).tap();
				await expect(page.getByRole('dialog')).toBeVisible();
				await check('options');
			});
		});
	}
}

for (const path of ['/', '/workout']) {
	test(`with 5 years of workouts ${path} opens in under 1 second and a start answers in under 100 ms, on a slow CPU`, async ({
		page,
		context,
	}) => {
		test.setTimeout(90_000);
		await page.goto(path);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await seedFiveYears(page);
		await addRoutines(
			page,
			Array.from({ length: 8 }, (_, index) => ({
				...{ id: `r${index}`, name: `Routine ${index}` },
				plan: ROUTINE_IDS.map((id): Plan[number] => [id, 'reps', 8, 8, 8, 8]),
			})),
		);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
		// Best of three: a busy machine only ever makes a run slower.
		const opened: number[] = [];
		for (let run = 0; run < 3; run++) {
			await page.reload({ waitUntil: 'commit' });
			opened.push(
				await page.evaluate(
					() =>
						new Promise<number>((done) => {
							const look = () => {
								const found = [...document.querySelectorAll('main button')].some((element) =>
									element.textContent?.includes('Start Routine 0'),
								);
								if (found) done(performance.now());
								else requestAnimationFrame(look);
							};
							look();
						}),
				),
			);
		}
		console.log(`start screen ${path}: ${opened.map((ms) => ms.toFixed(0)).join(', ')} ms`);
		expect(Math.min(...opened)).toBeLessThan(OPEN_MS);

		const answers: number[] = [];
		const starts: number[] = [];
		for (let run = 0; run < 3; run++) {
			await page.goto(path);
			await expect(button(page, 'Start Routine 0')).toBeVisible();
			await button(page, 'Start Routine 0').evaluate((element) => {
				window.tapped = new Promise((done) => {
					element.addEventListener(
						'click',
						({ timeStamp }) => {
							let answered = 0;
							const look = () => {
								const now = performance.now() - timeStamp;
								if (!answered && element.getAttribute('aria-disabled') === 'true') answered = now;
								if (document.querySelector('fieldset input')) done({ answered, started: now });
								else requestAnimationFrame(look);
							};
							requestAnimationFrame(look);
						},
						{ capture: true, once: true },
					);
				});
			});
			await button(page, 'Start Routine 0').tap();
			const { answered, started } = await page.evaluate(() => window.tapped);
			expect(answered).toBeGreaterThan(0);
			answers.push(answered);
			starts.push(started);
			await expect(main(page).getByRole('group', { name: /^Set \d+$/ })).toHaveCount(24);
			await addDatabase(page);
			await page.evaluate(async () => {
				const db = await gymdrnDatabase.openDatabase();
				const open = await db.openWorkout();
				if (open) await db.save({}, { workouts: [open.id] });
				db.close();
			});
		}
		const middle = (all: number[]) => [...all].sort((a, b) => a - b)[1] ?? Number.POSITIVE_INFINITY;
		const text = (all: number[]) => all.map((ms) => ms.toFixed(0)).join(', ');
		console.log(`start answered ${path}: ${text(answers)} ms, workout shown: ${text(starts)} ms`);
		expect(middle(answers)).toBeLessThan(TAP_MS);
		expect(middle(starts)).toBeLessThan(STARTED_MS);
	});
}
