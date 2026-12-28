import { readdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// Checks that every screen has to pass. Screens are found by themselves: a new one is covered as
// soon as its folder exists. One with a parameter needs an example here.
const EXAMPLES: Record<string, string> = {
	'exercises/[id]': 'exercises/custom',
	'exercises/[id]/edit': 'exercises/custom/edit',
};
const LONG = 'Desenvolvimento'.repeat(6);
const HEIGHT = 740;
const MOST_TABS = 40;

const screens = readdirSync('src/routes', { recursive: true, encoding: 'utf8' })
	.map((file) => file.replaceAll('\\', '/'))
	.filter((file) => file.endsWith('+page.svelte'))
	.map((file) => file.slice(0, -'/+page.svelte'.length))
	.sort();

/** Opens a screen, with a custom exercise whose name and notes are one long word. */
async function open(page: Page, screen: string) {
	const path = EXAMPLES[screen] ?? screen;
	expect(path, 'add an example of this screen to EXAMPLES').not.toContain('[');
	await page.goto('/exercises/new');
	await page.getByRole('textbox', { name: 'Name' }).fill(LONG);
	await page.getByRole('textbox', { name: 'Notes' }).fill(LONG);
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(LONG);
	const custom = new URL(page.url()).pathname.split('/').pop() ?? '';
	await page.goto(`/${path.replace('custom', custom)}`);
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Page not found');
	await page.waitForLoadState('networkidle');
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
		// A checkbox or radio is hidden, and its label is what people see.
		const seen = focused.matches('[type="checkbox"], [type="radio"]')
			? (focused.closest('label') ?? focused)
			: focused;
		const { left, width, top, bottom } = seen.getBoundingClientRect();
		const clear = [top + 4, bottom - 4].every((y) => {
			const above = document.elementFromPoint(left + width / 2, y);
			return !!above && seen.contains(above);
		});
		return clear ? '' : seen.outerHTML.slice(0, 120);
	});

for (const screen of screens) {
	test.describe(`/${screen}`, () => {
		for (const width of [360, 390]) {
			test(`long text never widens the page at ${width} px`, async ({ page }) => {
				await page.setViewportSize({ width, height: HEIGHT });
				await open(page, screen);
				expect(await tooWide(page)).toBe('');
				const fields = page.locator(
					'main :is(textarea, input:not([type="checkbox"], [type="radio"], [type="number"]))',
				);
				for (const field of await fields.all()) {
					// Not the saved name, so a search finds nothing and offers to create it.
					await field.fill(`${LONG}x`);
					await page.waitForTimeout(100);
					expect(await tooWide(page)).toBe('');
				}
			});
		}

		test('the keyboard focus is never hidden', async ({ page }) => {
			await page.setViewportSize({ width: 360, height: HEIGHT });
			await open(page, screen);
			for (const key of ['Tab', 'Shift+Tab']) {
				for (let press = 1; press <= MOST_TABS; press++) {
					await page.keyboard.press(key);
					await expect.poll(() => hiddenFocus(page), `${key} ${press}`).toBe('');
					if (await page.evaluate(() => document.activeElement === document.body)) break;
				}
			}
		});
	});
}
