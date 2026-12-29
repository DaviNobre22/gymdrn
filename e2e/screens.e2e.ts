import { readdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { addDatabase } from './support/database';

// Checks that every screen has to pass. Screens are found by themselves, but only in the state a
// new phone shows. One with a parameter needs an example here, one that sends people elsewhere
// without saved data fails until open() saves it, and one that only looks different with saved
// data has to be added by hand, as the open workout is.
const EXAMPLES: Record<string, string> = {
	'exercises/[id]': 'exercises/custom',
	'exercises/[id]/edit': 'exercises/custom/edit',
	'exercises/[id]/progress': 'exercises/custom/progress',
	'history/[id]': 'history/past',
	'routines/[id]': 'routines/routine',
	'routines/[id]/add': 'routines/routine/add',
};
const LONG = 'Desenvolvimento'.repeat(6);
const HEIGHT = 740;
const MOST_TABS = 60;
// A list this long never ends, so only its first rows are checked.
const ENDLESS = ['exercises', 'routines/[id]/add', 'routines/draft/add', 'workout/add'];
const NEEDS_WORKOUT = ['workout/add'];

const screens = readdirSync('src/routes', { recursive: true, encoding: 'utf8' })
	.map((file) => file.replaceAll('\\', '/'))
	.filter((file) => /(^|\/)\+page(@.*)?\.svelte$/.test(file))
	// A folder in brackets, such as (app), isn't part of the address.
	.map((file) => file.replace(/\/?\+page[^/]*$/, '').replace(/\([^/]+\)\/?/g, ''))
	.sort();
const cases = [
	...screens.map((screen) => ({ screen, workout: NEEDS_WORKOUT.includes(screen) })),
	{ screen: '', workout: true },
	// A routine still being made, on the screens of any other routine.
	{ screen: 'routines/draft', workout: false },
	{ screen: 'routines/draft/add', workout: false },
];

/** Saves a finished workout and a routine, both with this exercise and a name of one long word. */
async function addSaved(page: Page, exerciseId: string) {
	await addDatabase(page);
	await page.evaluate(
		async ([exerciseId, name]) => {
			const db = await gymdrnDatabase.openDatabase();
			const finishedAt = Date.now() - 86_400_000;
			const numbers = { kind: 'weight' as const, weight: 80, reps: 5, seconds: null };
			const startedAt = finishedAt - 3_600_000;
			await db.save({
				workouts: [{ id: 'past', name, startedAt, finishedAt, exerciseIds: [exerciseId] }],
				sets: [0, 1].map((order) => ({
					...{ id: `past-${order}`, workoutId: 'past', exerciseId, order },
					...{ ...numbers, doneAt: finishedAt - 60_000 },
				})),
				routines: [
					{ id: 'routine', name, order: 0, exercises: [{ exerciseId, sets: [numbers, numbers] }] },
				],
			});
			db.close();
		},
		[exerciseId, LONG] as const,
	);
}

/**
 * Opens a screen, with a custom exercise whose name and notes are one long word, a finished
 * workout and a routine with it, and with that exercise in an open workout if asked.
 */
async function open(page: Page, screen: string, workout: boolean) {
	const path = EXAMPLES[screen] ?? screen;
	expect(path, 'add an example of this screen to EXAMPLES').not.toContain('[');
	await page.goto('/exercises/new');
	await page.getByRole('textbox', { name: 'Name' }).fill(LONG);
	await page.getByRole('textbox', { name: 'Notes' }).fill(LONG);
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(LONG);
	const custom = new URL(page.url()).pathname.split('/').pop() ?? '';
	// The screens a new phone shows empty stay empty.
	if (screen in EXAMPLES) await addSaved(page, custom);
	if (workout) {
		await page.goto('/');
		await page.getByRole('button', { name: 'Start workout' }).tap();
		await page.getByRole('link', { name: 'Add exercise' }).tap();
		await page.getByRole('searchbox').fill(LONG);
		await page.getByRole('main').getByRole('listitem').getByText(LONG).tap();
		await expect(page.getByRole('region', { name: LONG })).toBeVisible();
	}
	if (screen.startsWith('routines/draft')) {
		await page.goto('/routines/new');
		await page.getByRole('textbox', { name: 'Name' }).fill(LONG);
		await page.getByRole('button', { name: 'Continue' }).tap();
		await page.getByRole('link', { name: 'Add exercise' }).tap();
		await page.getByRole('searchbox').fill(LONG);
		await page.getByRole('main').getByRole('listitem').getByText(LONG).tap();
		await expect(page.getByRole('region', { name: LONG })).toBeVisible();
	}
	const address = `/${path.replace('custom', custom)}`;
	await page.goto(address);
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Page not found');
	if (ENDLESS.includes(screen)) await expect(page.getByRole('status')).toBeVisible();
	if (workout && screen === '') {
		// Enough sets for the screen to scroll, or nothing could end up behind the Dock.
		for (let number = 2; number <= 6; number++) {
			await page.getByRole('button', { name: 'Add set' }).tap();
			await expect(page.getByRole('group', { name: `Set ${number}`, exact: true })).toBeVisible();
		}
	}
	await page.waitForLoadState('networkidle');
	expect(new URL(page.url()).pathname, 'the screen sent us elsewhere').toBe(address);
}

/** What sticks out of the page sideways, or '' when it all fits. */
const tooWide = (page: Page) =>
	page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		if (scrollWidth <= clientWidth) return '';
		// The innermost element whose text sticks out of it.
		const wide = [...document.querySelectorAll('main *')].findLast(
			(element) => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1,
		);
		return `${scrollWidth - clientWidth} px too wide: ${wide?.outerHTML.slice(0, 120)}`;
	});

/** What the focus is on when something covers it or it is off the screen, or ''. */
const hiddenFocus = (page: Page) =>
	page.evaluate(() => {
		const focused = document.activeElement;
		if (!focused || focused === document.body) return '';
		// These are hidden, and what people see is the label or the chart around them.
		const seen = focused.matches('[type="checkbox"], [type="radio"], [type="range"]')
			? (focused.closest('label, [data-chart]') ?? focused)
			: focused;
		const { left, width, top, bottom } = seen.getBoundingClientRect();
		const clear = [top + 4, bottom - 4].every((y) => {
			const above = document.elementFromPoint(left + width / 2, y);
			return !!above && seen.contains(above);
		});
		return clear ? '' : seen.outerHTML.slice(0, 120);
	});

for (const { screen, workout } of cases) {
	test.describe(`/${screen}${workout ? ' with an open workout' : ''}`, () => {
		for (const width of [360, 390]) {
			test(`long text never widens the page at ${width} px`, async ({ page }) => {
				await page.setViewportSize({ width, height: HEIGHT });
				await open(page, screen, workout);
				expect(await tooWide(page)).toBe('');
				const fields = page.locator(
					'main :is(textarea, input:not([type="checkbox"], [type="radio"], [type="number"]))',
				);
				for (const field of await fields.all()) {
					// A search finds the saved name, and then nothing, which offers to create it.
					for (const text of [LONG, `${LONG}x`]) {
						await field.fill(text);
						await page.waitForTimeout(100);
						expect(await tooWide(page)).toBe('');
					}
				}
			});
		}

		test('the keyboard focus is never hidden', async ({ page }) => {
			await page.setViewportSize({ width: 360, height: HEIGHT });
			await open(page, screen, workout);
			// From the top, wherever the screen put the focus or the last tap was.
			await page.evaluate(() => {
				document.body.tabIndex = -1;
				document.body.focus();
				document.body.removeAttribute('tabindex');
			});
			const focused = () => page.evaluateHandle(() => document.activeElement);
			const isBody = (element: Element | null) => element === document.body;
			const stops = { Tab: 0, 'Shift+Tab': 0 };
			let first = await focused();
			for (const key of ['Tab', 'Shift+Tab'] as const) {
				let end = false;
				while (!end && stops[key] < MOST_TABS) {
					await page.keyboard.press(key);
					await expect.poll(() => hiddenFocus(page), `${key} ${stops[key] + 1}`).toBe('');
					const now = await focused();
					if (await now.evaluate(isBody)) break;
					stops[key]++;
					if (key === 'Tab' && stops.Tab === 1) first = now;
					// Going back, Chrome can jump from the first element to the last one.
					end = key === 'Shift+Tab' && (await now.evaluate((a, b) => a === b, first));
				}
			}
			expect(stops.Tab, 'nothing on the screen gets the focus').toBeGreaterThan(0);
			const fromTop = await first.evaluate(
				(element) =>
					element ===
					[...document.querySelectorAll('a, button, input, select, textarea')].find((one) =>
						one.checkVisibility({ visibilityProperty: true }),
					),
			);
			expect(fromTop, 'the keyboard started at the top').toBe(true);
			if (ENDLESS.includes(screen)) return;
			expect(stops.Tab, 'the end of the screen was not reached').toBeLessThan(MOST_TABS);
			// Fewer on the way back means the focus was lost before the end, one way or the other.
			expect(stops['Shift+Tab'], 'stops on the way back').toBe(stops.Tab);
		});
	});
}
