import { chromium, expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';

const TABS = [
	{ path: '/', en: 'Today', pt: 'Hoje' },
	{ path: '/workout', en: 'Workout', pt: 'Treino' },
	{ path: '/nutrition', en: 'Nutrition', pt: 'Nutrição' },
];
/** Each opens from a button on a tab, which stays the open one. */
const INNER = [
	{ path: '/exercises', en: 'Exercises', pt: 'Exercícios', tab: 'Workout' },
	{ path: '/history', en: 'History', pt: 'Histórico', tab: 'Workout' },
	{ path: '/settings', en: 'Settings', pt: 'Ajustes', tab: 'Today' },
];
const SCREENS = [...TABS, ...INNER];
const LIGHT_BAR = /^#f/i;
const DARK_BAR = /^#[01]/i;

const title = (page: Page, name: string) =>
	expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const choose = (page: Page, group: string, option: string) =>
	page.getByRole('group', { name: group }).getByText(option, { exact: true }).click();
const background = (page: Page) =>
	page.evaluate(() => {
		const canvas = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
		for (const element of [document.body, document.documentElement]) {
			canvas.fillStyle = getComputedStyle(element).backgroundColor;
			canvas.fillRect(0, 0, 1, 1);
			const [red = 0, , , alpha] = canvas.getImageData(0, 0, 1, 1).data;
			if (alpha === 255) return red > 127 ? 'light' : 'dark';
		}
		return 'none';
	});
const barColour = (page: Page) =>
	page.evaluate(
		() =>
			[...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].find(
				(meta) => !meta.media || matchMedia(meta.media).matches,
			)?.content ?? '',
	);

test('every tab opens with no signal, by touch and by keyboard', async ({ page, context }) => {
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);

	const nav = page.getByRole('navigation', { name: 'Main' });
	// The focus goes back to the page when a navigation ends, which can be after its title shows.
	const navigated = () => expect(page.locator('body')).toBeFocused();
	for (const { path, en } of [...TABS].reverse()) {
		await nav.getByRole('link', { name: en, exact: true }).tap();
		await title(page, en);
		expect(new URL(page.url()).pathname).toBe(path);
		await expect(page).toHaveTitle(`${en} · gymdrn`);
		await expect(nav.locator('[aria-current="page"]')).toHaveText(en);
		await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
		await navigated();
	}

	for (const { en } of TABS) {
		const link = nav.getByRole('link', { name: en, exact: true });
		for (let presses = 0; presses < 15; presses++) {
			if (await link.evaluate((element) => element.matches(':focus-visible'))) break;
			await page.keyboard.press('Tab');
		}
		await expect(link).toBeFocused();
		const outline = await link.evaluate((element) => getComputedStyle(element).outlineStyle);
		expect(outline).not.toBe('none');
		await page.keyboard.press('Enter');
		await title(page, en);
		await navigated();
	}

	const main = page.getByRole('main');
	for (const { path, en, tab } of INNER) {
		await nav.getByRole('link', { name: tab, exact: true }).tap();
		await title(page, tab);
		await navigated();
		const link = main.getByRole('link', { name: en, exact: true });
		for (const open of [() => link.tap(), () => link.press('Enter')]) {
			await open();
			await title(page, en);
			expect(new URL(page.url()).pathname).toBe(path);
			await expect(page).toHaveTitle(`${en} · gymdrn`);
			await expect(nav.locator('[aria-current="page"]')).toHaveText(tab);
			await navigated();
			await main.getByRole('link', { name: tab, exact: true }).tap();
			await title(page, tab);
			await navigated();
		}
	}

	await page.goto('/any/deep/address');
	await title(page, 'Page not found');
	await page.getByRole('main').getByRole('link', { name: 'Go to workout' }).tap();
	await title(page, 'Workout');
});

for (const colorScheme of ['light', 'dark'] as const) {
	test(`every screen is accessible in the ${colorScheme} theme`, async ({ page }) => {
		await page.emulateMedia({ colorScheme });
		for (const path of [...SCREENS.map((screen) => screen.path), '/any/deep/address']) {
			await page.goto(path);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
			const { violations } = await scan(page);
			expect(violations.map(({ id, nodes }) => `${path} ${id}: ${nodes[0]?.html}`)).toEqual([]);
			for (const target of await page.locator('a, button, select, label:has(input)').all()) {
				expect((await target.boundingBox())?.height, path).toBeGreaterThanOrEqual(44);
			}
		}
	});
}

test('the theme follows the phone, can be changed, and is remembered', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/settings');
	await expect(page.getByRole('radio', { name: 'System' }).first()).toBeChecked();
	expect(await background(page)).toBe('light');
	await expect.poll(() => barColour(page)).toMatch(LIGHT_BAR);
	await page.emulateMedia({ colorScheme: 'dark' });
	expect(await background(page)).toBe('dark');
	await expect.poll(() => barColour(page)).toMatch(DARK_BAR);

	await choose(page, 'Theme', 'Light');
	expect(await background(page)).toBe('light');
	await expect.poll(() => barColour(page)).toMatch(LIGHT_BAR);
	await page.reload();
	await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked();
	expect(await background(page)).toBe('light');
	await expect.poll(() => barColour(page)).toMatch(LIGHT_BAR);

	await choose(page, 'Theme', 'System');
	expect(await background(page)).toBe('dark');
	await page.emulateMedia({ colorScheme: 'light' });
	expect(await background(page)).toBe('light');
	expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull();
});

test('every colour works in both themes, chosen or from the phone', async ({ page }) => {
	const colours = () =>
		page.evaluate(() => {
			const names =
				'ground surface fill ink ink-2 line line-control primary on-primary accent on-accent accent-soft danger glass'.split(
					' ',
				);
			const probe = document.body.appendChild(document.createElement('i'));
			return names.map((name) => {
				// An invalid or missing colour falls back to the one inherited.
				const resolved = ['rgb(1, 2, 3)', 'rgb(4, 5, 6)'].map((inherited) => {
					document.body.style.color = inherited;
					probe.style.color = `var(--color-${name})`;
					return getComputedStyle(probe).color;
				});
				return resolved[0] === resolved[1] ? resolved[0] : `${name} is not a colour`;
			});
		});
	const seen: Record<string, (string | undefined)[]> = {};
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		await page.goto('/settings');
		await title(page, 'Settings');
		seen[colorScheme] = await colours();
		expect(seen[colorScheme].filter((colour) => !colour?.startsWith('rgb'))).toEqual([]);
	}
	for (const [index, colour] of (seen.light ?? []).entries()) {
		expect(colour).not.toBe(seen.dark?.[index]);
	}
	await choose(page, 'Theme', 'Light');
	expect(await colours()).toEqual(seen.light);
	await page.emulateMedia({ colorScheme: 'light' });
	await choose(page, 'Theme', 'Dark');
	expect(await colours()).toEqual(seen.dark);
});

test('the app font is there with no signal, and its digits line up', async ({ page, context }) => {
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await title(page, 'Today');
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);
	await page.reload();
	await title(page, 'Today');

	const { loaded, widths } = await page.evaluate(async () => {
		await document.fonts.ready;
		const probe = document.body.appendChild(document.createElement('span'));
		return {
			loaded: [...document.fonts].filter((font) => font.status === 'loaded').map((f) => f.family),
			widths: ['1111', '0000', '8888'].map((digits) => {
				probe.textContent = digits;
				return probe.getBoundingClientRect().width;
			}),
		};
	});
	expect(loaded.map((family) => family.replaceAll('"', ''))).toEqual(['Geist']);
	expect(new Set(widths).size).toBe(1);
});

test('the open tab has a filled icon, so it does not depend on colour', async ({ page }) => {
	await page.goto('/history');
	await title(page, 'History');
	const nav = page.getByRole('navigation', { name: 'Main' });
	await expect(nav.locator('[data-filled]')).toHaveCount(1);
	await expect(nav.locator('[aria-current="page"] [data-filled]')).toHaveCount(1);
});

test.describe('before the app code runs', () => {
	test.use({ serviceWorkers: 'block' });

	test('the chosen theme is already on, so nothing flashes', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'light' });
		await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
		await page.route('**/*.js', (route) => route.abort());
		await page.goto('/');
		await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
		expect(await background(page)).toBe('dark');
	});

	for (const { locale, own, other } of [
		{ locale: 'pt-BR', own: 'pt', other: 'en' },
		{ locale: 'en-US', own: 'en', other: 'pt' },
	] as const) {
		test.describe(locale, () => {
			test.use({ locale });

			test('only the active language is downloaded', async ({ page }) => {
				const bodies: Promise<string>[] = [];
				page.on('response', (response) => {
					if (new URL(response.url()).pathname.endsWith('.js')) bodies.push(response.text());
				});
				await page.goto('/', { waitUntil: 'networkidle' });
				await title(page, own === 'pt' ? 'Hoje' : 'Today');
				await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${own}`));
				const code = (await Promise.all(bodies)).join('\n');
				for (const screen of SCREENS.slice(1)) {
					// As a whole text: the database has a table called customExercises.
					expect(code).toMatch(new RegExp(`["'\`]${screen[own]}["'\`]`));
					expect(code).not.toMatch(new RegExp(`["'\`]${screen[other]}["'\`]`));
				}
			});
		});
	}
});

test.describe('on a phone in Portuguese', () => {
	test.use({ locale: 'pt-BR' });

	test('the language can be changed with no signal and no reload, and is remembered', async ({
		page,
		context,
	}) => {
		await page.goto('/settings');
		await title(page, 'Ajustes');
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.reload();
		await title(page, 'Ajustes');
		await context.setOffline(true);
		await page.evaluate(() => Object.assign(window, { sameVisit: true }));

		await choose(page, 'Idioma', 'English');
		await title(page, 'Settings');
		await expect(page).toHaveTitle('Settings · gymdrn');
		await expect(page.locator('html')).toHaveAttribute('lang', /^en/);
		expect(await page.evaluate(() => 'sameVisit' in window)).toBe(true);
		await page.reload();
		await title(page, 'Settings');
		await expect(page.getByRole('radio', { name: 'English' })).toBeChecked();

		await choose(page, 'Language', 'System');
		await title(page, 'Ajustes');
		expect(await page.evaluate(() => localStorage.getItem('language'))).toBeNull();
	});
});

test('opens and still changes theme when settings can not be saved', async ({ page }) => {
	const errors: Error[] = [];
	page.on('pageerror', (error) => errors.push(error));
	await page.addInitScript(() => {
		Object.defineProperty(window, 'localStorage', {
			get() {
				throw new DOMException('blocked', 'SecurityError');
			},
		});
	});
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/settings');
	await title(page, 'Settings');
	await choose(page, 'Theme', 'Dark');
	expect(await background(page)).toBe('dark');
	await choose(page, 'Language', 'Português');
	await title(page, 'Ajustes');
	expect(errors).toEqual([]);
});

test.describe('when the app code can not be loaded', () => {
	test.use({ serviceWorkers: 'block' });

	test.beforeEach(async ({ page }) => {
		await page.goto('/settings', { waitUntil: 'networkidle' });
		await page.route('**/_app/**', (route) => route.abort());
	});

	test('a screen says so and offers to try again, instead of "not found"', async ({ page }) => {
		await page.getByRole('link', { name: 'Nutrition', exact: true }).tap();
		await title(page, 'Couldn’t open this screen');
		await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
		await page.unroute('**/_app/**');
		await page.getByRole('button', { name: 'Try again' }).tap();
		await title(page, 'Nutrition');
	});

	test('a language goes back to the one in use', async ({ page }) => {
		const errors: Error[] = [];
		page.on('pageerror', (error) => errors.push(error));
		await choose(page, 'Language', 'Português');
		await expect(
			page.getByRole('group', { name: 'Language' }).getByRole('radio', { name: 'System' }),
		).toBeChecked();
		await title(page, 'Settings');
		expect(await page.evaluate(() => localStorage.getItem('language'))).toBeNull();
		expect(errors).toEqual([]);
	});
});

test.describe('iPhone-sized screen', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('nothing sits under the notch, the home bar or the tab bar', async ({ page, context }) => {
		const cdp = await context.newCDPSession(page);
		const insets = { top: 59, left: 20, bottom: 34, right: 20 };
		await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
		for (const { path } of SCREENS) {
			await page.goto(path);
			await expect(page.getByRole('navigation')).toBeVisible();
			const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
			expect(heading?.y).toBeGreaterThanOrEqual(insets.top);
			expect(heading?.x).toBeGreaterThanOrEqual(insets.left);
			for (const link of await page.getByRole('navigation').getByRole('link').all()) {
				const box = await link.boundingBox();
				if (!box) throw new Error('tab not visible');
				expect(box.y + box.height).toBeLessThanOrEqual(844 - insets.bottom);
				expect(box.x).toBeGreaterThanOrEqual(insets.left);
				expect(box.x + box.width).toBeLessThanOrEqual(390 - insets.right);
			}
			const nav = await page.getByRole('navigation').boundingBox();
			// It floats: the page shows on every side of it.
			expect(Math.round((nav?.y ?? 0) + (nav?.height ?? 0))).toBe(844 - insets.bottom);
			expect(nav?.x).toBeGreaterThanOrEqual(insets.left);

			// Long content must be able to scroll clear of the tab bar.
			await page.evaluate(() => {
				const last = document.createElement('p');
				last.id = 'last';
				last.textContent = 'last';
				last.style.marginTop = '2000px';
				document.querySelector('main')?.append(last);
				scrollTo(0, document.documentElement.scrollHeight);
			});
			const last = await page.locator('#last').boundingBox();
			expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(nav?.y ?? 0);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
			);
			expect(overflow).toBe(0);
		}
	});

	// An installed app on iOS 26 or later gets a blur over its top, down into the header, unless
	// WebKit finds a solid bar fixed there: over 10 px tall and nearly as wide as the screen.
	test('a solid strip behind the status bar keeps the iPhone blur away', async ({
		page,
		context,
	}) => {
		const cdp = await context.newCDPSession(page);
		const insets = { top: 59, bottom: 34 };
		await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
		const strip = () =>
			page.evaluate(() => {
				let element = document.elementFromPoint(innerWidth / 2, 4);
				while (element && getComputedStyle(element).position !== 'fixed') {
					element = element.parentElement;
				}
				if (!element) return null;
				const { backgroundColor, backdropFilter, opacity } = getComputedStyle(element);
				const { top, width, height } = element.getBoundingClientRect();
				const solid =
					backgroundColor === getComputedStyle(document.body).backgroundColor &&
					backdropFilter === 'none' &&
					opacity === '1';
				return { top, width, height, solid };
			});
		const whole = (height: number) => ({ top: 0, width: 390, height, solid: true });
		const clear = async (height: number, path: string) => {
			expect(await strip(), path).toEqual(whole(height));
			const parts = await page.locator('main > header :is(a, button, h1)').all();
			expect(parts.length, path).toBeGreaterThan(0);
			for (const part of parts) {
				expect((await part.boundingBox())?.y, path).toBeGreaterThanOrEqual(height + 8);
			}
		};
		const inner = ['/settings/account', '/exercises/new', '/routines/new', '/exercises/Pullups'];
		for (const colorScheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme });
			for (const path of [...SCREENS.map((screen) => screen.path), ...inner]) {
				await page.goto(path);
				await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
				await clear(insets.top, path);
				// The least it is in an installed iPhone app. Chrome skips that rule: tokens.test.ts reads it.
				await page.evaluate(() =>
					document.documentElement.style.setProperty('--top-strip', '12px'),
				);
				await clear(12, `${path}, no safe area`);
				await page.evaluate(() => {
					document.documentElement.style.removeProperty('--top-strip');
					document.body.style.minHeight = '3000px';
					scrollTo(0, 500);
				});
				expect(await page.evaluate(() => scrollY), path).toBe(500);
				expect(await strip(), `${path}, scrolled`).toEqual(whole(insets.top));
			}
		}
	});
});

test('the tab bar keeps its size where the browser shows a scrollbar', async ({ baseURL }) => {
	// Tests hide scrollbars, and phones draw them over the page. A desktop browser makes room for one.
	const browser = await chromium.launch({
		channel: 'chrome',
		ignoreDefaultArgs: ['--hide-scrollbars'],
	});
	try {
		const page = await browser.newPage({
			baseURL,
			isMobile: false,
			viewport: { width: 390, height: 844 },
		});
		const sizes: unknown[] = [];
		for (const { path } of SCREENS) {
			await page.goto(path);
			await page.addStyleTag({ content: '::-webkit-scrollbar { width: 15px }' });
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			if (path === '/exercises') {
				await expect(
					page.getByRole('listitem').getByText('Barbell Squat', { exact: true }),
				).toBeVisible();
				const taken = await page.evaluate(() => innerWidth - document.body.clientWidth);
				expect(taken).toBeGreaterThan(0);
			}
			const { x, width } = (await page.getByRole('navigation').boundingBox()) ?? {};
			sizes.push({ x, width });
		}
		expect(sizes).toEqual(SCREENS.map(() => sizes[0]));
	} finally {
		await browser.close();
	}
});

test('a button that is not the main one is flat, with an edge only for who asks for one', async ({
	page,
}) => {
	await page.goto('/workout');
	const look = () =>
		page.getByRole('link', { name: 'History' }).evaluate((element) => {
			const { boxShadow, borderTopWidth, borderTopStyle } = getComputedStyle(element);
			return { boxShadow, border: `${borderTopWidth} ${borderTopStyle}` };
		});
	expect(await look()).toEqual({ boxShadow: 'none', border: '0px solid' });
	await page.emulateMedia({ contrast: 'more' });
	expect((await look()).boxShadow).toMatch(/ 0px 0px 0px 1px$/);
	await page.emulateMedia({ contrast: 'no-preference', forcedColors: 'active' });
	expect((await look()).border).toBe('1px solid');
});

test('a button keeps its strong edge when the phone asks for more contrast, pressed or not', async ({
	page,
}) => {
	await page.goto('/workout');
	await page.emulateMedia({ contrast: 'more' });
	const start = page.getByRole('button', { name: 'Start workout' });
	const edge = () => start.evaluate((element) => getComputedStyle(element).boxShadow);
	const strong = await edge();
	expect(strong).toMatch(/ 0px 0px 0px 1px$/);
	await start.evaluate((element) => element.setAttribute('aria-disabled', 'true'));
	expect(await edge()).toBe(strong);
	await page.emulateMedia({ contrast: 'no-preference' });
	expect(await edge()).not.toBe(strong);
});

test('the tab bar is glass, and solid when the phone asks for more contrast or less transparency', async ({
	page,
	context,
}) => {
	await page.goto('/exercises');
	const glass = () =>
		page.getByRole('navigation', { name: 'Main' }).evaluate((nav) => {
			const { backdropFilter, backgroundColor } = getComputedStyle(nav);
			const canvas = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
			canvas.fillStyle = backgroundColor;
			canvas.fillRect(0, 0, 1, 1);
			const alpha = canvas.getImageData(0, 0, 1, 1).data[3] ?? 0;
			return { blurred: backdropFilter.includes('blur'), seeThrough: alpha < 255 };
		});
	expect(await glass()).toEqual({ blurred: true, seeThrough: true });
	await page.emulateMedia({ contrast: 'more' });
	expect(await glass()).toEqual({ blurred: false, seeThrough: false });
	await page.emulateMedia({ contrast: 'no-preference' });
	const cdp = await context.newCDPSession(page);
	const features = [{ name: 'prefers-reduced-transparency', value: 'reduce' }];
	await cdp.send('Emulation.setEmulatedMedia', { features });
	expect(await glass()).toEqual({ blurred: false, seeThrough: false });
});

/** Elements that move or grow when pressed or changed. */
const moving = (page: Page) =>
	page.evaluate(
		() =>
			[...document.querySelectorAll('body *')].filter((element) => {
				const style = getComputedStyle(element);
				const durations = style.transitionDuration.split(',').map(Number.parseFloat);
				const moves = style.transitionProperty
					.split(',')
					.some(
						(property, index) =>
							/all|transform|scale|translate|rotate/.test(property) &&
							(durations[index % durations.length] ?? 0) > 0,
					);
				return moves || style.animationName !== 'none';
			}).length,
	);

test('reduced motion turns movement off', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await page.goto('/settings');
	await title(page, 'Settings');
	expect(await moving(page)).toBeGreaterThan(0);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	for (const { path } of SCREENS) {
		await page.goto(path);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await expect(page.getByRole('navigation')).toBeVisible();
		expect(await moving(page)).toBe(0);
		const link = page.getByRole('navigation').getByRole('link').first();
		const box = await link.boundingBox();
		await page.mouse.move((box?.x ?? 0) + 5, (box?.y ?? 0) + 5);
		await page.mouse.down();
		const { transform, scale } = await link.evaluate((element) => {
			const { transform, scale } = getComputedStyle(element);
			return { transform, scale };
		});
		expect([transform, scale]).toEqual(['none', 'none']);
		await page.mouse.up();
	}
});
