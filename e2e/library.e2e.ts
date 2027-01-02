import { expect, type Locator, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { still } from './support/motion';

declare global {
	interface Window {
		painted: Promise<{ ms: number; text: string }>;
	}
}

const SEARCH_MS = 50;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search exercises' });
const rows = (page: Page) => page.getByRole('main').getByRole('listitem');
const row = (page: Page, name: string) => rows(page).filter({ hasText: name }).first();
const count = (page: Page) => page.getByRole('status');

/** Opens a filter, which is a button called `label` until something is chosen, and picks `option`. */
async function choose(page: Page, label: 'Muscle' | 'Equipment', option: string) {
	await page.getByRole('button', { name: new RegExp(`^${label}`) }).tap();
	const sheet = page.getByRole('dialog', { name: label });
	await sheet.getByRole('button', { name: new RegExp(`^${option}, `) }).tap();
	await expect(sheet).toBeHidden();
}

async function openLibrary(page: Page) {
	await page.goto('/exercises');
	await expect(count(page)).toHaveText('897 exercises');
}

async function goOffline(page: Page) {
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await page.context().setOffline(true);
}

/** Types one letter and returns the time until its results were painted, and what they said. */
async function typeLetter(page: Page, letter: string) {
	// Armed in its own call, so the letter can't arrive before the listener.
	await page.evaluate(() => {
		window.painted = new Promise((done) => {
			addEventListener(
				'input',
				(event) => {
					requestAnimationFrame(() => {
						// Runs right after this frame's layout and paint.
						const { port1, port2 } = new MessageChannel();
						port1.onmessage = () =>
							done({
								ms: performance.now() - event.timeStamp,
								text: document.querySelector('[role="status"]')?.textContent ?? '',
							});
						port2.postMessage(null);
					});
				},
				{ capture: true, once: true },
			);
		});
	});
	await page.keyboard.type(letter);
	return page.evaluate(() => window.painted);
}

test('search shows results in under 50 ms per letter on a slow CPU', async ({ page, context }) => {
	test.setTimeout(60_000);
	await openLibrary(page);
	const cdp = await context.newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
	const query = 'tríceps pull';
	const best = Array.from(query, () => Number.POSITIVE_INFINITY);
	// Best of three: a busy machine only ever makes a run slower.
	for (let run = 0; run < 3; run++) {
		await search(page).fill('');
		await expect(count(page)).toHaveText('897 exercises');
		await search(page).focus();
		for (const [index, letter] of [...query].entries()) {
			const { ms, text } = await typeLetter(page, letter);
			best[index] = Math.min(best[index] ?? ms, ms);
			// The results painted in that frame must be the final ones, not the previous letter's.
			await page.waitForTimeout(150);
			expect(text).toBe(await count(page).textContent());
		}
	}
	console.log(`search per letter: ${best.map((ms) => ms.toFixed(0)).join(', ')} ms`);
	expect(Math.max(...best)).toBeLessThan(SEARCH_MS);
});

test('search and filters combine, and an empty result offers to create the exercise', async ({
	page,
}) => {
	await openLibrary(page);
	await search(page).fill('BÍCEPS curl');
	await expect(count(page)).not.toHaveText('897 exercises');
	const searched = Number.parseInt((await count(page).textContent()) ?? '', 10);
	await choose(page, 'Equipment', 'Dumbbell');
	await expect(count(page)).not.toHaveText(`${searched} exercises`);
	const filtered = Number.parseInt((await count(page).textContent()) ?? '', 10);
	expect(filtered).toBeGreaterThan(0);
	expect(filtered).toBeLessThan(searched);
	await expect(rows(page).first()).toContainText('Dumbbell');
	// What would leave nothing can't be chosen, so the search is what empties the list.
	await page.getByRole('button', { name: 'Muscle' }).tap();
	const calves = page
		.getByRole('dialog', { name: 'Muscle' })
		.getByRole('button', { name: /^Calves/ });
	await expect(calves).toBeDisabled();
	await page.keyboard.press('Escape');
	await choose(page, 'Muscle', 'Biceps');
	await search(page).fill('squat');
	await expect(count(page)).toHaveText('0 exercises');
	await expect(page.getByText('No exercises found.')).toBeVisible();

	await page.getByRole('button', { name: 'Clear Muscle' }).tap();
	await page.getByRole('button', { name: 'Clear Equipment' }).tap();
	await search(page).fill('Zercher sled');
	await page.getByRole('link', { name: 'Create “Zercher sled”' }).click();
	await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Zercher sled');
});

test('all of a part of the body can be chosen at once, and cleared in one tap', async ({
	page,
}) => {
	await openLibrary(page);
	await page.getByRole('button', { name: 'Muscle' }).tap();
	await page.getByRole('button', { name: /^All .*: Legs$/ }).tap();
	const chosen = page.getByRole('button', { name: 'Muscle: Legs' });
	await expect(chosen).toBeFocused();
	await expect(count(page)).not.toHaveText('897 exercises');
	await page.getByRole('button', { name: 'Clear Muscle' }).tap();
	await expect(count(page)).toHaveText('897 exercises');
	await expect(page.getByRole('button', { name: 'Muscle' })).toBeFocused();
});

test('only the rows near the screen are in the page', async ({ page }) => {
	await openLibrary(page);
	const first = await rows(page).first().getAttribute('aria-posinset');
	expect(first).toBe('1');
	for (const where of [0, 0.5, 1]) {
		await page.evaluate(
			(part) => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * part),
			where,
		);
		await expect
			.poll(() =>
				page.evaluate(() => {
					// Some row must cover the middle of the screen, or people scroll through blanks.
					const element = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
					return !!element?.closest('main li');
				}),
			)
			.toBe(true);
		expect(await rows(page).count()).toBeLessThanOrEqual(40);
	}
	// Popular ones first, then the others, each a list of its own.
	const { COMMON } = await import('../src/lib/exercises/common');
	const others = `${897 - COMMON.length}`;
	await expect(rows(page).last()).toHaveAttribute('aria-posinset', others);
	await expect(rows(page).last()).toHaveAttribute('aria-setsize', others);
	// The last row can be read above the tab bar.
	const last = await rows(page).last().boundingBox();
	const nav = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
	expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(nav?.y ?? 0);
	// The search stays reachable.
	await expect(search(page)).toBeInViewport();
});

test('the list, not its controls, gets most of the screen', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openLibrary(page);
	const nav = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
	const wholeRows = async () => {
		const boxes = await rows(page).evaluateAll((all) =>
			all.map((element) => {
				const { top, bottom } = element.getBoundingClientRect();
				const under = document.elementFromPoint(innerWidth / 2, top + 2);
				return { bottom, seen: top >= 0 && !!under && element.contains(under) };
			}),
		);
		return boxes.filter(({ bottom, seen }) => seen && bottom <= (nav?.y ?? 0)).length;
	};
	expect(await wholeRows()).toBeGreaterThanOrEqual(6);
	await page.evaluate(() => scrollTo(0, 3000));
	await expect.poll(wholeRows).toBeGreaterThanOrEqual(7);
});

/** What is on top at the middle of each row, so rows under the controls or the tabs don't count. */
const topRow = (page: Page) =>
	page.evaluate(() => {
		const seen = [...document.querySelectorAll('main li')].filter((element) => {
			const { left, top, width, height } = element.getBoundingClientRect();
			const above = document.elementFromPoint(left + width / 2, top + height / 2);
			return !!above && element.contains(above);
		});
		return Math.min(...seen.map((element) => Number(element.getAttribute('aria-posinset'))));
	});

test('a new search or filter shows its best results, however far down the list was', async ({
	page,
}) => {
	await openLibrary(page);
	const scrollDown = async () => {
		await page.evaluate(() => scrollTo(0, 6000));
		await expect.poll(() => topRow(page)).toBeGreaterThan(10);
	};
	await scrollDown();
	await search(page).click();
	await page.keyboard.type('press');
	await expect(count(page)).not.toHaveText('897 exercises');
	await expect.poll(() => topRow(page)).toBe(1);
	await expect(search(page)).toBeFocused();

	await search(page).fill('');
	await expect(count(page)).toHaveText('897 exercises');
	for (const [label, option] of [
		['Muscle', 'Chest'],
		['Equipment', 'Barbell'],
	] as const) {
		await page.evaluate(() => scrollTo(0, 2000));
		await expect.poll(() => topRow(page)).toBeGreaterThan(10);
		await choose(page, label, option);
		await expect.poll(() => topRow(page)).toBe(1);
	}
});

for (const way of ['the phone’s back button', 'the link to all exercises'] as const) {
	test(`coming back with ${way} keeps the search, filter and place in the list`, async ({
		page,
	}) => {
		await openLibrary(page);
		await choose(page, 'Equipment', 'Barbell');
		await search(page).fill('press');
		await expect(rows(page).first()).toContainText(/press/i);
		await page.evaluate(() => scrollTo(0, 900));
		await page.waitForTimeout(200);
		const scroll = await page.evaluate(() => scrollY);
		expect(scroll).toBeGreaterThan(300);
		const name = await page.evaluate(
			() =>
				document
					.elementFromPoint(innerWidth / 2, innerHeight / 2)
					?.closest('li')
					?.querySelector('a')
					?.getAttribute('href') ?? '',
		);
		await page.locator(`main li a[href="${name}"]`).tap();
		await expect(page.getByRole('heading', { name: 'Instructions' })).toBeVisible();
		if (way === 'the phone’s back button') await page.goBack();
		else await page.getByRole('link', { name: 'All exercises' }).tap();
		await expect(search(page)).toHaveValue('press');
		await expect(page.getByRole('button', { name: 'Equipment: Barbell' })).toBeVisible();
		await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll);
		await expect(page.locator(`main li a[href="${name}"]`)).toBeInViewport();
	});
}

test('the link to all exercises keeps the search after an edit, and works from an address', async ({
	page,
}) => {
	await openLibrary(page);
	await page.goto('/exercises/new?name=Zercher sled');
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zercher sled');
	await page.goto('/exercises/Plank');
	await page.getByRole('link', { name: 'All exercises' }).tap();
	await expect(count(page)).toHaveText('898 exercises');
	await expect(search(page)).toHaveValue('');

	await search(page).fill('zercher sl');
	await row(page, 'Zercher sled').getByRole('link').tap();
	await page.getByRole('link', { name: 'Edit' }).tap();
	await page.getByRole('textbox', { name: 'Notes' }).fill('Heavy');
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByText('Heavy')).toBeVisible();
	await page.getByRole('link', { name: 'All exercises' }).tap();
	await expect(search(page)).toHaveValue('zercher sl');
	await expect(count(page)).toHaveText('1 exercise');
});

test('what has the keyboard focus is never behind the controls or the tabs', async ({ page }) => {
	await openLibrary(page);
	await page.getByRole('button', { name: 'Equipment' }).focus();
	const covered = () =>
		page.evaluate(() => {
			const element = document.activeElement;
			if (!element?.closest('main li')) return 'not on a row';
			const { left, width, top, bottom } = element.getBoundingClientRect();
			return [top + 4, bottom - 4]
				.map((y) => document.elementFromPoint(left + width / 2, y))
				.every((above) => !!above && element.contains(above))
				? ''
				: element.textContent;
		});
	for (let step = 0; step < 25; step++) {
		await page.keyboard.press('Tab');
		await expect.poll(covered, `Tab ${step + 1}`).toBe('');
	}
	for (let step = 0; step < 24; step++) {
		await page.keyboard.press('Shift+Tab');
		await expect.poll(covered, `Shift+Tab ${step + 1}`).toBe('');
	}
});

test.describe('when something can not be loaded', () => {
	test.use({ serviceWorkers: 'block' });

	test('the list says so and can be tried again', async ({ page }) => {
		await page.addInitScript(() => {
			const { open } = IDBFactory.prototype;
			IDBFactory.prototype.open = function (...args) {
				if (!document.documentElement.dataset.repaired) throw new DOMException('broken');
				return open.apply(this, args);
			};
		});
		await page.goto('/exercises');
		await expect(page.getByText('Couldn’t load the exercises.')).toBeVisible();
		await page.evaluate(() => {
			document.documentElement.dataset.repaired = 'yes';
		});
		await page.getByRole('button', { name: 'Try again' }).tap();
		await expect(count(page)).toHaveText('897 exercises');
		await expect(page.getByText('Couldn’t load the exercises.')).toHaveCount(0);
	});

	test('the instructions say so and can be tried again', async ({ page }) => {
		await page.route(/instructions/, (route) => route.abort());
		await page.goto('/exercises/Barbell_Squat');
		await expect(page.getByText('Couldn’t load the instructions.')).toBeVisible();
		await page.unroute(/instructions/);
		await page.getByRole('button', { name: 'Try again' }).tap();
		await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible();
		await expect(page.getByText('Couldn’t load the instructions.')).toHaveCount(0);
	});
});

test.describe('on a small phone in Portuguese', () => {
	test.use({ locale: 'pt-BR', viewport: { width: 360, height: 740 } });

	for (const name of ['Desenvolvimento Arnold', 'Desenvolvimento'.repeat(4)]) {
		test(`the name “${name}” fits beside the edit button`, async ({ page }) => {
			const overflow = () =>
				page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
				);
			await page.goto(`/exercises/new?name=${name}`);
			await page.getByRole('button', { name: 'Salvar' }).tap();
			const heading = page.getByRole('heading', { level: 1 });
			await expect(heading).toHaveText(name);
			const text = await heading.evaluate((element) => {
				// The letters, which can stick out of the heading's own box.
				const range = document.createRange();
				range.selectNodeContents(element);
				const { left, right, top, bottom } = range.getBoundingClientRect();
				return { left, right, top, bottom };
			});
			const edit = page.getByRole('link', { name: 'Editar' });
			const button = await edit.boundingBox();
			if (!button) throw new Error('no edit button');
			const apart =
				text.right <= button.x || text.bottom <= button.y || text.top >= button.y + button.height;
			expect(apart, `${JSON.stringify(text)} ${JSON.stringify(button)}`).toBe(true);
			expect(text.right).toBeLessThanOrEqual(360);
			expect(await overflow()).toBe(0);
			await edit.tap();
			await expect(page.getByRole('textbox', { name: 'Nome' })).toHaveValue(name);
			expect(await overflow()).toBe(0);
			await page.goto('/exercises');
			await page.getByRole('searchbox').fill(name);
			await expect(count(page)).toHaveText('1 exercício');
			expect(await overflow()).toBe(0);
		});
	}
});

for (const width of [360, 390]) {
	test(`long text without spaces never widens the page or moves the tabs at ${width} px`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 740 });
		const fits = async () => {
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
			);
			expect(overflow).toBe(0);
			const nav = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
			// Floating 12px above the bottom edge.
			expect(Math.round((nav?.y ?? 0) + (nav?.height ?? 0))).toBe(728);
		};
		const word = 'Desenvolvimento'.repeat(4);
		await openLibrary(page);
		await search(page).fill(word);
		const create = page.getByRole('link', { name: `Create “${word}”` });
		await expect(create).toBeVisible();
		await fits();
		// All of the text is readable, inside the button.
		const cut = await create.evaluate(
			(element) =>
				element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
		);
		expect(cut).toBe(false);

		await create.tap();
		const link = `https://www.youtube.com/playlist?list=PL${'a1B2c3D4'.repeat(6)}`;
		await page.getByRole('textbox', { name: 'Notes' }).fill(link);
		await page.getByRole('button', { name: 'Save' }).tap();
		await expect(page.getByText(link)).toBeVisible();
		await fits();
	});
}

test('the list loads apart from the instructions, and both work offline', async ({ page }) => {
	const loaded: string[] = [];
	page.on('response', async (response) => {
		const body = await response.text().catch(() => '');
		if (body.includes('Barbell_Guillotine_Bench_Press')) {
			loaded.push(body.includes('Lie back on a flat bench') ? 'instructions' : 'list');
		}
	});
	await page.goto('/workout', { waitUntil: 'networkidle' });
	expect(loaded).toEqual([]);
	await openLibrary(page);
	await page.waitForLoadState('networkidle');
	expect(loaded).toEqual(['list']);

	await goOffline(page);
	await search(page).fill('barbell bench press - medium');
	await row(page, 'Barbell Bench Press').getByRole('link').tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(
		'Barbell Bench Press - Medium Grip',
	);
	await expect(page).toHaveTitle('Barbell Bench Press - Medium Grip · gymdrn');
	const steps = page.getByRole('main').getByRole('listitem');
	await expect(steps.first()).toContainText('Lie back on a flat bench');
	await expect(
		page.getByRole('img', {
			name: 'Muscle map. Main: Chest. Also works: Shoulders, Triceps.',
		}),
	).toBeVisible();
	await page.getByRole('link', { name: 'All exercises' }).tap();
	await expect(search(page)).toBeVisible();

	// Opened straight from an address too, and an unknown one is not found.
	await page.goto('/exercises/Plank');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plank');
	await page.goto('/exercises/no-such-exercise');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
	await page.goto('/exercises/Iron_Cross');
	await expect(page.getByText('There are no instructions for this exercise.')).toBeVisible();
});

test.describe('in Portuguese', () => {
	test.use({ locale: 'pt-BR' });

	test('names, muscles and instructions are in Portuguese', async ({ page }) => {
		await page.goto('/exercises');
		await page.getByRole('searchbox', { name: 'Buscar exercícios' }).fill('triceps pulley');
		await row(page, 'Tríceps Pulley').getByRole('link').tap();
		await expect(page.getByRole('heading', { level: 1 })).toContainText('Tríceps Pulley');
		await expect(
			page.getByRole('img', { name: /^Mapa dos músculos\. Principais: Tríceps/ }),
		).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Como fazer' })).toBeVisible();
	});
});

test('a custom exercise can be added, found, edited, and is still there after closing', async ({
	page,
}) => {
	await openLibrary(page);
	await page.getByRole('link', { name: 'New exercise' }).tap();
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByText('Give the exercise a name.')).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Name' })).toBeFocused();
	await expect(page.getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-invalid', 'true');

	await page.getByRole('textbox', { name: 'Name' }).fill('  Empurrar caminhão  ');
	await page.getByRole('group', { name: 'How it’s logged' }).getByText('Time').tap();
	await page.getByRole('combobox', { name: 'Equipment' }).selectOption({ label: 'Other' });
	await page.getByRole('combobox', { name: 'Main muscle' }).selectOption({ label: 'Quads' });
	await page.getByRole('group', { name: 'Also works' }).getByText('Glutes').tap();
	await page.getByRole('textbox', { name: 'Notes' }).fill('Heavy');
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Empurrar caminhão');
	await expect(
		page.getByRole('img', { name: 'Muscle map. Main: Quads. Also works: Glutes.' }),
	).toBeVisible();
	await expect(page.getByText('Heavy')).toBeVisible();

	// The form is gone from the history, so going back doesn't open it again.
	await page.goBack();
	await expect(count(page)).toHaveText('898 exercises');
	await search(page).fill('caminhao');
	await expect(count(page)).toHaveText('1 exercise');
	await expect(rows(page).first()).toContainText('Yours');

	await rows(page).first().getByRole('link').tap();
	await page.getByRole('link', { name: 'Edit' }).tap();
	await expect(page.getByRole('combobox', { name: 'Main muscle' })).toHaveValue('quadriceps');
	await expect(page.getByRole('checkbox', { name: 'Glutes' })).toBeChecked();
	await expect(page.getByRole('radio', { name: 'Time' })).toBeChecked();
	await page.getByRole('textbox', { name: 'Name' }).fill('Puxar caminhão');
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Puxar caminhão');
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Puxar caminhão');

	await page.goto('/exercises');
	await expect(count(page)).toHaveText('898 exercises');
	await search(page).fill('caminhão');
	await expect(row(page, 'Puxar caminhão')).toBeVisible();
	await expect(row(page, 'Empurrar caminhão')).toHaveCount(0);
});

/** Whether the whole element is on screen, with nothing on top of it. */
const uncovered = (target: Locator) =>
	target.evaluate((element) => {
		const { left, width, top, bottom } = element.getBoundingClientRect();
		return [top + 4, bottom - 4].every((y) => {
			const above = document.elementFromPoint(left + width / 2, y);
			return !!above && element.contains(above);
		});
	});

test('a custom exercise that can not be saved says so and keeps what was typed', async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/exercises/new');
	await page.getByRole('textbox', { name: 'Name' }).fill('Sled push');
	await page.evaluate(() => {
		IDBObjectStore.prototype.put = () => {
			throw new DOMException('full', 'QuotaExceededError');
		};
	});
	const failed = page.getByRole('alert');
	const save = page.getByRole('button', { name: 'Save' });
	await save.tap();
	await expect(failed).toHaveText('Couldn’t save. Nothing was lost: try again.');
	// Seen where the person just tapped, not above the screen or behind the tab bar.
	await expect.poll(() => uncovered(failed)).toBe(true);
	await expect.poll(() => uncovered(save)).toBe(true);
	await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Sled push');
	expect(new URL(page.url()).pathname).toBe('/exercises/new');

	// The same from the keyboard, with the form at its top.
	await page.getByRole('textbox', { name: 'Name' }).fill('Sled pull');
	await page.evaluate(() => scrollTo(0, 0));
	await page.keyboard.press('Enter');
	await expect.poll(() => uncovered(failed)).toBe(true);
});

test('what has the keyboard focus in the form is never behind the tabs', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/exercises/new');
	await page.getByRole('textbox', { name: 'Name' }).focus();
	const save = page.getByRole('button', { name: 'Save' });
	for (let step = 0; step < 30; step++) {
		await page.keyboard.press('Tab');
		// A checkbox or radio is hidden, and its label is what people see.
		const focused = page.locator(
			'main label:has(:focus), main :is(select, textarea, button):focus',
		);
		await expect.poll(() => uncovered(focused), `Tab ${step + 1}`).toBe(true);
		if (await save.evaluate((element) => element.matches(':focus'))) return;
	}
	throw new Error('the save button was never reached');
});

for (const colorScheme of ['light', 'dark'] as const) {
	test(`the filters are accessible in the ${colorScheme} theme`, async ({ page }) => {
		await page.emulateMedia({ colorScheme });
		await openLibrary(page);
		for (const label of ['Muscle', 'Equipment'] as const) {
			await page.getByRole('button', { name: label }).tap();
			const sheet = page.getByRole('dialog', { name: label });
			await expect(sheet).toBeVisible();
			await still(page);
			const { violations } = await scan(page);
			expect(violations.map(({ id, nodes }) => `${label} ${id}: ${nodes[0]?.html}`)).toEqual([]);
			for (const target of await sheet.getByRole('button').all()) {
				expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			}
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
		}
	});

	test(`the exercise screens are accessible in the ${colorScheme} theme`, async ({ page }) => {
		await page.emulateMedia({ colorScheme });
		for (const path of ['/exercises', '/exercises/Barbell_Squat', '/exercises/new']) {
			await page.goto(path);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			await page.waitForLoadState('networkidle');
			await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
			await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Page not found');
			const { violations } = await scan(page);
			expect(violations.map(({ id, nodes }) => `${path} ${id}: ${nodes[0]?.html}`)).toEqual([]);
			for (const target of await page.locator('a, button, select, label:has(input)').all()) {
				expect((await target.boundingBox())?.height, path).toBeGreaterThanOrEqual(44);
			}
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
			);
			expect(overflow).toBe(0);
		}
	});
}

test('everything you type in or pick from has an edge you can see, and never zooms the iPhone', async ({
	page,
}) => {
	for (const path of ['/exercises', '/exercises/new']) {
		await page.goto(path);
		const fields = page.getByRole('main').locator('input:not(.sr-only), select, textarea, .chip');
		await expect(fields.first()).toBeVisible();
		const looks = await fields.evaluateAll((all) => {
			const probe = document.body.appendChild(document.createElement('i'));
			probe.style.color = 'var(--color-line-control)';
			const edge = getComputedStyle(probe).color;
			return all.map((element) => {
				const { borderTopColor, borderTopWidth, fontSize } = getComputedStyle(element);
				return (
					borderTopColor === edge && borderTopWidth === '1px' && Number.parseFloat(fontSize) >= 16
				);
			});
		});
		expect(looks.length).toBeGreaterThanOrEqual(3);
		expect(looks, path).not.toContain(false);
	}
});

test.describe('while something is still loading', () => {
	test.use({ serviceWorkers: 'block' });

	test('the list shows where the exercises will be, then the exercises', async ({ page }) => {
		let arrive = () => {};
		const arrived = new Promise<void>((resolve) => {
			arrive = resolve;
		});
		await page.route('**/*.js', async (route) => {
			const response = await route.fetch();
			if ((await response.text()).includes('Barbell_Guillotine_Bench_Press')) await arrived;
			await route.fulfill({ response });
		});
		await page.goto('/exercises');
		const placeholder = page.locator('[data-skeleton]');
		await expect(placeholder).toBeVisible();
		await expect(page.getByText('Loading')).toBeAttached();
		const before = await placeholder.boundingBox();
		arrive();
		await expect(count(page)).toHaveText('897 exercises');
		await expect(placeholder).toHaveCount(0);
		// Nothing jumps when the exercises take its place.
		const list = await page.getByRole('heading', { name: 'Popular' }).boundingBox();
		expect(list?.y).toBe(before?.y);
	});

	test('the instructions show where the steps will be, then the steps', async ({ page }) => {
		let arrive = () => {};
		const arrived = new Promise<void>((resolve) => {
			arrive = resolve;
		});
		await page.route(/instructions/, async (route) => {
			await arrived;
			await route.continue();
		});
		await page.goto('/exercises/Barbell_Squat');
		await expect(page.locator('[data-skeleton]')).toBeVisible();
		arrive();
		await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible();
		await expect(page.locator('[data-skeleton]')).toHaveCount(0);
	});
});
