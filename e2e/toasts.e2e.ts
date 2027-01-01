import { expect, type Locator, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase } from './support/database';
import { endRestIn, messages, STAY_MS, shortMessages } from './support/messages';
import { still } from './support/motion';
import { seed } from './support/places';

/** One of the longest names of the list, in both languages. */
const LONG = 'Alternate_Incline_Dumbbell_Curl';
type Language = 'en' | 'pt';

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const inSheet = (page: Page, name: string) =>
	page.getByRole('dialog').getByRole('button', { name, exact: true });

/** Lets `setFull` make every write fail after the phone accepted it. */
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

/** Puts the exercise with the long name first in the open workout. */
async function addLong(page: Page) {
	await addDatabase(page);
	await page.evaluate(async (exerciseId) => {
		const db = await gymdrnDatabase.openDatabase();
		const open = await db.get('workouts', 'open');
		if (!open) throw new Error('No workout');
		const set = { id: 'long', workoutId: 'open', exerciseId, order: 0, doneAt: null };
		await db.save({
			workouts: [{ ...open, exerciseIds: [exerciseId, ...open.exerciseIds] }],
			sets: [{ ...set, kind: 'weight', weight: 10, reps: 5, seconds: null }],
		});
		db.close();
	}, LONG);
}

async function removeLong(page: Page, language: Language = 'en') {
	await page.locator('main [aria-haspopup=dialog]').nth(1).tap();
	await inSheet(page, language === 'en' ? 'Remove exercise' : 'Remover exercício').tap();
}

async function removeSet(page: Page) {
	await button(page, /^Options for set/)
		.first()
		.tap();
	await inSheet(page, 'Remove set').tap();
}

async function finish(page: Page, name: string) {
	const done = main(page).getByRole('button', { name: 'Done', exact: true }).first();
	await done.tap();
	await expect(done).toHaveAttribute('aria-pressed', 'true');
	await button(page, 'Finish').tap();
	await page.getByRole('dialog').getByRole('textbox').fill(name);
	await inSheet(page, 'Finish workout').tap();
}

async function deleteHere(page: Page, options: string, action: string) {
	await button(page, options).tap();
	await inSheet(page, action).tap();
	await still(page);
	await inSheet(page, 'Yes, delete it').tap();
}

/** Every message: how to make it show, what it says and offers. */
const ALL: { name: string; says: string; button?: string; show: (page: Page) => Promise<void> }[] =
	[
		{
			...{ name: 'a removed set', says: 'Set removed.', button: 'Undo' },
			async show(page) {
				await page.goto('/workout');
				await removeSet(page);
			},
		},
		{
			...{ name: 'a change that was not saved', says: 'Couldn’t save that change.' },
			button: 'Try again',
			async show(page) {
				await page.goto('/workout');
				await setFull(page, true);
				await button(page, 'Add set').first().tap();
			},
		},
		{
			...{ name: 'a saved workout', says: 'Workout saved.', button: 'Save as routine' },
			async show(page) {
				await page.goto('/workout');
				await finish(page, 'Leg day');
			},
		},
		{
			...{ name: 'a deleted workout', says: 'Workout deleted.' },
			async show(page) {
				await page.goto('/history/past');
				await deleteHere(page, 'Workout options', 'Delete workout');
			},
		},
		{
			...{ name: 'a deleted routine', says: 'Routine deleted.' },
			async show(page) {
				await page.goto('/routines/routine');
				await deleteHere(page, 'Routine options', 'Delete routine');
			},
		},
		{
			...{ name: 'a routine that was not saved', button: 'Dismiss' },
			says: 'Couldn’t save. Nothing was lost: try again.',
			async show(page) {
				await page.goto('/routines/routine');
				await expect(button(page, 'Add set').first()).toBeVisible();
				await setFull(page, true);
				await button(page, 'Add set').first().tap();
			},
		},
		{
			...{ name: 'the end of the rest', says: 'Rest over', button: 'Go to workout' },
			async show(page) {
				await page.goto('/history');
				await expect(page.getByRole('navigation')).toBeVisible();
				await endRestIn(page, 200);
			},
		},
	];

/** Nothing of its text is cut, and it is big enough to read. */
async function expectReadable(message: Locator, says: string) {
	const text = message.getByText(says, { exact: true }).filter({ visible: true }).last();
	await expect(text).toBeInViewport({ ratio: 1 });
	const { cut, size } = await text.evaluate((element) => ({
		cut:
			element.scrollWidth > element.clientWidth + 1 ||
			element.scrollHeight > element.clientHeight + 1,
		size: Number.parseFloat(getComputedStyle(element).fontSize),
	}));
	expect(cut, 'the text is cut').toBe(false);
	expect(size).toBeGreaterThanOrEqual(15);
}

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe(`in the ${colorScheme} theme`, () => {
		for (const { name, says, button: action, show } of ALL) {
			test(`${name} is told in the one place, in the one look`, async ({ page }) => {
				await page.emulateMedia({ colorScheme });
				await limitWrites(page);
				await seed(page);
				await show(page);
				const message = messages(page);
				await expect(message).toHaveCount(1);
				await still(page);
				await expectReadable(message, says);
				const look = await message.evaluate((element) => {
					const bar = document.querySelector('nav.glass, section.glass');
					const box = element.getBoundingClientRect();
					const { backgroundColor, backdropFilter, boxShadow } = getComputedStyle(element);
					return {
						gap: (bar?.getBoundingClientRect().top ?? 0) - box.bottom,
						background: backgroundColor,
						backdropFilter,
						shadow: boxShadow,
						page: getComputedStyle(document.body).color,
						icons: element.querySelectorAll('svg').length,
					};
				});
				expect(look.gap).toBeCloseTo(8, 0);
				// Solid and the other way round from the page: glass is only for what stays.
				expect(look.background).toBe(look.page);
				expect(look.backdropFilter).toBe('none');
				// On a dark page it would fall as a grey band on the message below.
				if (colorScheme === 'dark') expect(look.shadow).toMatch(/^none$|rgba\(\d+, \d+, \d+, 0\)/);
				expect(look.icons, 'its kind is not only told by words').toBeGreaterThan(0);
				if (action) {
					const control = message.locator('button, a').filter({ hasText: action });
					const { background, faint, height, width } = await control.evaluate((element) => {
						const probe = element.appendChild(document.createElement('i'));
						probe.style.backgroundColor = 'var(--color-flat-faint)';
						const faint = getComputedStyle(probe).backgroundColor;
						probe.remove();
						return {
							background: getComputedStyle(element).backgroundColor,
							faint,
							height: element.getBoundingClientRect().height,
							width: element.getBoundingClientRect().width,
						};
					});
					expect(background, 'it looks like a button').not.toBe('rgba(0, 0, 0, 0)');
					// Putting a message away must not look like the thing to do.
					expect(background === faint, 'only putting it away is faint').toBe(action === 'Dismiss');
					expect(Math.min(height, width)).toBeGreaterThanOrEqual(48);
				}
				const { violations } = await scan(page);
				expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
			});
		}
	});
}

for (const [language, says, undo] of [
	['en', 'Removed Alternate Incline Dumbbell Curl.', 'Undo'],
	['pt', /^Removido: .{20,}\.$/, 'Desfazer'],
] as const) {
	test(`a long name is told whole on a narrow phone, what happened first (${language})`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 640 });
		await page.addInitScript((language) => localStorage.setItem('language', language), language);
		await seed(page);
		await addLong(page);
		await page.goto('/workout');
		await removeLong(page, language);
		await still(page);
		const text = messages(page).getByText(says).filter({ visible: true }).last();
		await expect(text).toBeInViewport({ ratio: 1 });
		expect(
			await text.evaluate(
				({ scrollWidth, clientWidth, scrollHeight, clientHeight }) =>
					scrollWidth <= clientWidth + 1 && scrollHeight <= clientHeight + 1,
			),
		).toBe(true);
		await expect(button(page, undo)).toBeInViewport({ ratio: 1 });
		// It takes two lines, and what gets the focus stays above all of it.
		const hidden = await page.evaluate(() => {
			const message = document.querySelector('.message.open > *') as HTMLElement;
			const { top, height } = message.getBoundingClientRect();
			const controls = [
				...document.querySelectorAll<HTMLElement>('main button, main input, main a'),
			];
			const under = controls.filter((element) => {
				if (message.contains(element) || !element.checkVisibility()) return false;
				scrollTo(0, 0);
				element.focus();
				return element.getBoundingClientRect().bottom > top;
			});
			return { height, under: under.length };
		});
		expect(hidden.height).toBeGreaterThan(56);
		expect(hidden.under).toBe(0);
	});
}

test('no message moves the page', async ({ page }) => {
	await limitWrites(page);
	await seed(page);
	const top = () =>
		main(page)
			.getByRole('heading', { level: 2 })
			.first()
			.evaluate((element) => element.getBoundingClientRect().top);

	await page.goto('/workout');
	const before = await top();
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await expect(main(page).getByRole('alert')).toBeVisible();
	expect(await top()).toBe(before);

	await setFull(page, false);
	await page.goto('/routines/routine');
	const routine = await top();
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await expect(main(page).getByRole('alert')).toBeVisible();
	expect(await top()).toBe(routine);

	await setFull(page, false);
	await finishFrom(page);
	const saved = await top();
	await expect(messages(page)).toContainText('Workout saved.');
	await button(page, /^Start Pull/).tap();
	await expect(messages(page)).toHaveCount(0);
	await button(page, 'Finish').tap();
	await inSheet(page, 'Discard workout').tap();
	await inSheet(page, 'Yes, discard it').tap();
	await expect(button(page, /^Start Pull/)).toBeVisible();
	await expect(messages(page)).toHaveCount(0);
	expect(await top()).toBe(saved);
});

async function finishFrom(page: Page) {
	await page.goto('/workout');
	await finish(page, 'Leg day');
	await expect(button(page, /^Start Pull/)).toBeVisible();
	// Taps right after finishing were meant for the sheet.
	await page.waitForTimeout(500);
}

test('what happened goes away by itself, and what needs the person stays', async ({ page }) => {
	await shortMessages(page);
	await limitWrites(page);
	await seed(page);
	await page.goto('/routines/routine');
	await deleteHere(page, 'Routine options', 'Delete routine');
	await expect(messages(page)).toContainText('Routine deleted.');
	await expect(messages(page)).toHaveCount(0, { timeout: STAY_MS * 2 });

	// With something to do it waits, until that screen is left.
	await page.goto('/workout');
	await finish(page, 'Leg day');
	await expect(page.getByRole('link', { name: 'Save as routine' })).toBeVisible();
	await page.waitForTimeout(STAY_MS + 500);
	await expect(page.getByRole('link', { name: 'Save as routine' })).toBeVisible();
	await page.getByRole('navigation').getByRole('link', { name: 'Nutrition' }).tap();
	await page.getByRole('navigation').getByRole('link', { name: 'Workout' }).tap();
	await expect(button(page, 'Start workout')).toBeVisible();
	await expect(messages(page)).toHaveCount(0);
});

test('a workout with nothing left to do about it is only told for a while', async ({ page }) => {
	await shortMessages(page);
	await seed(page);
	await page.goto('/workout');
	// There is a routine of that name already.
	await finish(page, 'Pull');
	await expect(messages(page)).toContainText('Workout saved.');
	await expect(page.getByRole('link', { name: 'Save as routine' })).toHaveCount(0);
	await expect(messages(page)).toHaveCount(0, { timeout: STAY_MS * 2 });
});

test('a second tap on "Finish workout" never opens a new routine', async ({ page }) => {
	await seed(page);
	await page.goto('/workout');
	await page.evaluate(() => {
		const look = () => {
			const link = document.querySelector<HTMLElement>('a[href^="/routines/new?from="]');
			if (!link) return requestAnimationFrame(look);
			link.click();
			document.body.dataset.tapped = 'yes';
		};
		requestAnimationFrame(look);
	});
	await finish(page, 'Leg day');
	await expect(page.locator('body[data-tapped]')).toBeAttached();
	await page.waitForTimeout(500);
	expect(new URL(page.url()).pathname).toBe('/workout');
	await page.getByRole('link', { name: 'Save as routine' }).tap();
	await expect(page.getByRole('heading', { level: 1, name: 'New routine' })).toBeVisible();
});

test('a change that was not saved stays, and Try again saves it', async ({ page }) => {
	await shortMessages(page);
	await limitWrites(page);
	await seed(page);
	await page.goto('/workout');
	const sets = main(page).getByRole('region', { name: 'Barbell Squat' }).getByRole('group');
	await expect(sets).toHaveCount(3);
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	const problem = main(page).getByRole('alert');
	await expect(problem).toHaveText('Couldn’t save that change.');
	await page.waitForTimeout(STAY_MS + 500);
	await expect(problem).toBeVisible();

	// Failing again is told again.
	await page.evaluate(() => {
		document.body.dataset.told = '0';
		new MutationObserver((records) => {
			const told = records.some(({ addedNodes }) =>
				[...addedNodes].some(
					(node) =>
						node instanceof Element &&
						(node.matches('[role=alert]') || node.querySelector('[role=alert]')),
				),
			);
			if (told) document.body.dataset.told = String(Number(document.body.dataset.told) + 1);
		}).observe(document.body, { childList: true, subtree: true });
	});
	await button(page, 'Try again').tap();
	await expect(page.locator('body')).toHaveAttribute('data-told', '1');
	await expect(problem).toHaveText('Couldn’t save that change.');

	await setFull(page, false);
	await button(page, 'Try again').tap();
	await expect(problem).toHaveCount(0);
	await expect(messages(page)).toHaveCount(0);
	await page.reload();
	await expect(sets).toHaveCount(4);
});

test('a start that failed can be put away', async ({ page }) => {
	await limitWrites(page);
	await seed(page, { open: false });
	for (const path of ['/workout', '/routines/routine']) {
		await page.goto(path);
		await expect(button(page, 'Start Pull')).toBeVisible();
		await setFull(page, true);
		await button(page, 'Start Pull').tap();
		await expect(main(page).getByRole('alert')).toHaveText('Couldn’t start a workout. Try again.');
		await button(page, 'Dismiss').tap();
		await expect(main(page).getByRole('alert')).toHaveCount(0);
		await expect(messages(page)).toHaveCount(0);
		await setFull(page, false);
	}
});

for (const path of ['/history/past', '/routines/routine']) {
	test(`an Undo that failed is one message, that tries again (${path})`, async ({ page }) => {
		await shortMessages(page);
		await limitWrites(page);
		await seed(page);
		await page.goto(path);
		const rows = main(page)
			.getByRole('region', { name: 'Barbell Squat' })
			.getByRole('button', { name: /80 kg/ });
		await expect(rows).toHaveCount(3);
		await rows.first().tap();
		await inSheet(page, 'Remove set').tap();
		await expect(button(page, 'Undo')).toBeVisible();
		await setFull(page, true);
		await button(page, 'Undo').tap();
		const problem = main(page).getByRole('alert');
		await expect(problem).toHaveText('Couldn’t undo.');
		await expect(messages(page)).toHaveCount(1);
		// It stays true for as long as it is on screen.
		await page.waitForTimeout(STAY_MS + 500);
		await expect(problem).toBeVisible();
		await setFull(page, false);

		// Another change that is saved shows the Undo again, for its usual time.
		await rows.first().tap();
		await page.getByRole('dialog').getByRole('textbox', { name: 'Reps' }).fill('9');
		await inSheet(page, 'Save').tap();
		await expect(problem).toHaveCount(0);
		await expect(button(page, 'Undo')).toBeVisible();
		await setFull(page, true);
		await button(page, 'Undo').tap();
		await expect(problem).toHaveText('Couldn’t undo.');
		await setFull(page, false);
		await button(page, 'Try again').tap();
		await expect(rows).toHaveCount(3);
		await expect(rows.first()).toBeFocused();
		await expect(messages(page)).toHaveCount(0);
	});
}

for (const [action, says] of [
	['Add set', 'Couldn’t save. Nothing was lost: try again.'],
	['Start Pull', 'Couldn’t start a workout. Try again.'],
] as const) {
	test(`an Undo that failed is still there after "${action}" fails too`, async ({ page }) => {
		await limitWrites(page);
		await seed(page, { open: false });
		await page.goto('/routines/routine');
		const rows = main(page)
			.getByRole('region', { name: 'Barbell Squat' })
			.getByRole('button', { name: /80 kg/ });
		await rows.first().tap();
		await inSheet(page, 'Remove set').tap();
		await expect(rows).toHaveCount(2);
		await setFull(page, true);
		await button(page, 'Undo').tap();
		const problem = main(page).getByRole('alert');
		await expect(problem).toHaveText('Couldn’t undo.');
		await button(page, action).first().tap();
		await expect(problem).toHaveText(says);
		await button(page, 'Dismiss').tap();
		await expect(problem).toHaveText('Couldn’t undo.');
		await setFull(page, false);
		await button(page, 'Try again').tap();
		await expect(rows).toHaveCount(3);
		await expect(messages(page)).toHaveCount(0);
	});
}

test('an Undo that fails under another problem takes its place', async ({ page }) => {
	await limitWrites(page);
	await seed(page);
	await page.goto('/routines/routine');
	await button(page, 'Options for Barbell Squat').tap();
	await inSheet(page, 'Remove exercise').tap();
	await expect(button(page, 'Undo')).toBeVisible();
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	const problem = main(page).getByRole('alert');
	await expect(problem).toHaveText('Couldn’t save. Nothing was lost: try again.');
	await button(page, 'Undo').tap();
	await expect(problem).toHaveText('Couldn’t undo.');
	await setFull(page, false);
	await button(page, 'Try again').tap();
	await expect(main(page).getByRole('region', { name: 'Barbell Squat' })).toBeVisible();
	await expect(messages(page)).toHaveCount(0);
});

for (const [says, action] of [
	['Workout saved.', 'Save as routine'],
	['Treino salvo.', 'Salvar como rotina'],
] as const) {
	test(`at the usual text size "${action}" stays beside its message`, async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 640 });
		await seed(page);
		await page.goto('/workout');
		await finish(page, 'Leg day');
		await expect(page.getByRole('link', { name: 'Save as routine' })).toBeVisible();
		const height = await messages(page).evaluate(
			(element, { says, action }) => {
				const text = element.querySelector('p');
				const link = element.querySelector('a');
				if (!text || !link) return 0;
				text.textContent = says;
				link.textContent = action;
				return element.getBoundingClientRect().height;
			},
			{ says, action },
		);
		expect(height).toBeCloseTo(56, 1);
	});
}

test('Try again also saves a set whose Done failed meanwhile', async ({ page }) => {
	await limitWrites(page);
	await seed(page);
	await page.goto('/workout');
	const squat = main(page).getByRole('region', { name: 'Barbell Squat' });
	const done = squat.getByRole('button', { name: 'Done', exact: true }).first();
	await expect(done).toBeVisible();
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await expect(messages(page)).toHaveCount(1);
	await done.tap();
	const failed = squat.getByRole('alert');
	await expect(failed).toHaveText('Couldn’t save this set. Try again.');
	await expect(done).toHaveAttribute('aria-pressed', 'false');
	await setFull(page, false);
	// The Dock offers it too, for that set alone.
	await messages(page).getByRole('button', { name: 'Try again' }).tap();
	await expect(done).toHaveAttribute('aria-pressed', 'true');
	await expect(failed).toHaveCount(0);
	await expect(messages(page)).toHaveCount(0);
	await page.reload();
	await expect(done).toHaveAttribute('aria-pressed', 'true');
	await expect(squat.getByRole('group')).toHaveCount(4);
});

test('a Done that failed keeps saying so when something else is saved', async ({ page }) => {
	await limitWrites(page);
	await seed(page);
	await page.goto('/workout');
	const squat = main(page).getByRole('region', { name: 'Barbell Squat' });
	const done = squat.getByRole('button', { name: 'Done', exact: true }).first();
	await expect(done).toBeVisible();
	await setFull(page, true);
	await done.tap();
	const failed = squat.getByRole('alert');
	await expect(failed).toBeVisible();
	await setFull(page, false);
	await button(page, 'Add set').first().tap();
	await expect(squat.getByRole('group')).toHaveCount(4);
	await page.waitForTimeout(500);
	await expect(failed).toBeVisible();
	await done.tap();
	await expect(done).toHaveAttribute('aria-pressed', 'true');
	await expect(failed).toHaveCount(0);
});

test('Try again tapped twice leaves nothing behind', async ({ page }) => {
	await limitWrites(page);
	await seed(page);
	await page.goto('/workout');
	const squat = main(page).getByRole('region', { name: 'Barbell Squat' });
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await expect(button(page, 'Try again')).toBeVisible();
	await setFull(page, false);
	const again = await button(page, 'Try again').elementHandle();
	await again?.evaluate((element: HTMLElement) => element.click());
	await expect(messages(page)).toHaveCount(0);
	await again?.evaluate((element: HTMLElement) => element.click());
	await setFull(page, true);
	await squat.getByRole('button', { name: 'Done', exact: true }).first().tap();
	await expect(squat.getByRole('alert')).toBeVisible();
	// Its own row tells it.
	await expect(messages(page)).toHaveCount(0);
});

for (const path of ['/history/past', '/routines/routine']) {
	test(`the focus never gets lost with a message (${path})`, async ({ page }) => {
		await limitWrites(page);
		await seed(page);
		await page.goto(path);
		await main(page)
			.getByRole('region', { name: 'Barbell Squat' })
			.getByRole('button', { name: /80 kg/ })
			.first()
			.tap();
		await inSheet(page, 'Remove set').tap();
		await expect(button(page, 'Undo')).toBeFocused();
		await setFull(page, true);
		await page.keyboard.press('Enter');
		await expect(button(page, 'Try again')).toBeFocused();
		if (path === '/history/past') return;
		await button(page, 'Add set').first().tap();
		await button(page, 'Dismiss').focus();
		await page.keyboard.press('Enter');
		await expect(button(page, 'Try again')).toBeFocused();
	});
}

test('the focus goes to the title once a message is put away', async ({ page }) => {
	await limitWrites(page);
	await seed(page);
	await page.goto('/workout');
	const title = page.getByRole('heading', { level: 1 });
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await button(page, 'Try again').focus();
	await setFull(page, false);
	await page.keyboard.press('Enter');
	await expect(messages(page)).toHaveCount(0);
	await expect(title).toBeFocused();

	await page.goto('/routines/routine');
	await expect(button(page, 'Add set').first()).toBeVisible();
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await button(page, 'Dismiss').focus();
	await page.keyboard.press('Enter');
	await expect(messages(page)).toHaveCount(0);
	await expect(title).toBeFocused();
	// Focus that was somewhere else stays there. The first message has to be gone, not only leaving.
	await expect(button(page, 'Dismiss')).toHaveCount(0);
	await button(page, 'Add set').first().tap();
	await expect(button(page, 'Dismiss')).toBeVisible();
	await button(page, 'Add set').first().focus();
	await button(page, 'Dismiss').evaluate((element: HTMLElement) => element.click());
	await expect(messages(page)).toHaveCount(0);
	await expect(button(page, 'Add set').first()).toBeFocused();
});

for (const [width, percent] of [
	[320, 130],
	[320, 200],
	[360, 150],
	[412, 200],
] as const) {
	test(`with text at ${percent}% a message fits ${width} px, button and all`, async ({ page }) => {
		await page.setViewportSize({ width, height: 640 });
		await page.addInitScript(() => localStorage.setItem('language', 'pt'));
		await limitWrites(page);
		await seed(page);
		await addLong(page);
		await page.goto('/workout');
		await page.addStyleTag({ content: `html { font-size: ${percent}% }` });
		const fits = async (name: string) => {
			await still(page);
			const message = messages(page);
			await expect(message).toHaveCount(1);
			await expect(message).toBeInViewport({ ratio: 1 });
			await expect(button(page, name)).toBeInViewport({ ratio: 1 });
			const words = await message
				.locator('p')
				.filter({ visible: true })
				.evaluate((element) => {
					const { width } = element.getBoundingClientRect();
					const cut = element.scrollWidth > element.clientWidth + 1;
					return { cut, letters: width / Number.parseFloat(getComputedStyle(element).fontSize) };
				});
			expect(words.cut).toBe(false);
			expect(words.letters, 'a few letters on each line').toBeGreaterThan(5);
		};
		await removeLong(page, 'pt');
		await fits('Desfazer');
		await page.reload();
		await page.addStyleTag({ content: `html { font-size: ${percent}% }` });
		await expect(button(page, 'Adicionar série').first()).toBeVisible();
		await setFull(page, true);
		await button(page, 'Adicionar série').first().tap();
		await fits('Tentar de novo');
	});
}

test('in forced colours what to do still looks like a button', async ({ page }) => {
	await page.emulateMedia({ forcedColors: 'active' });
	await seed(page);
	await page.goto('/workout');
	await removeSet(page);
	await still(page);
	expect(
		await button(page, 'Undo').evaluate((element) =>
			Number.parseFloat(getComputedStyle(element).borderTopWidth),
		),
	).toBeGreaterThan(0);
});

test('messages together never cover each other, nor the end of the page', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await limitWrites(page);
	await seed(page);
	await page.goto('/routines/routine');
	await button(page, 'Options for Barbell Squat').tap();
	await inSheet(page, 'Remove exercise').tap();
	await expect(button(page, 'Undo')).toBeVisible();
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await expect(main(page).getByRole('alert')).toBeVisible();
	await endRestIn(page, 100);
	await expect(messages(page)).toHaveCount(3);
	await still(page);
	const boxes = await messages(page).evaluateAll((all) =>
		all
			.map((element) => {
				const { top, bottom } = element.getBoundingClientRect();
				return { top, bottom, text: element.textContent };
			})
			.sort((a, b) => b.bottom - a.bottom),
	);
	const [undo, problem, rest] = boxes;
	expect(undo?.text, 'the newest thing to undo is nearest to the thumb').toContain('Removed');
	expect(problem?.text).toContain('Couldn’t save.');
	expect(rest?.text).toContain('Rest over');
	expect((undo?.top ?? 0) - (problem?.bottom ?? 0)).toBeCloseTo(8, 0);
	expect((problem?.top ?? 0) - (rest?.bottom ?? 0)).toBeCloseTo(8, 0);

	await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
	const add = await main(page).getByRole('link', { name: 'Add exercise' }).boundingBox();
	expect((add?.y ?? 0) + (add?.height ?? 0)).toBeLessThanOrEqual(rest?.top ?? 0);
});

test('all messages fade out where they are when their screen is left', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await limitWrites(page);
	await seed(page);
	await page.goto('/routines/routine');
	const rows = main(page)
		.getByRole('region', { name: 'Barbell Squat' })
		.getByRole('button', { name: /80 kg/ });
	// The second takes the place of the first: its words fade in, and only then.
	for (const left of [2, 1]) {
		await rows.first().tap();
		await inSheet(page, 'Remove set').tap();
		await expect(rows).toHaveCount(left);
		await expect(button(page, 'Undo')).toBeVisible();
	}
	await setFull(page, true);
	await button(page, 'Add set').first().tap();
	await expect(main(page).getByRole('alert')).toBeVisible();
	await still(page);
	const seen = await page.evaluate(async () => {
		const look = () =>
			[...document.querySelectorAll('.message > *')]
				.filter((element) => element.checkVisibility({ visibilityProperty: true }))
				.map((element) => ({
					text: element.textContent.includes('Undo') ? 'undo' : 'problem',
					opacity: Number(getComputedStyle(element).opacity),
					words: Number(getComputedStyle(element.querySelector('p') ?? element).opacity),
					top: element.getBoundingClientRect().top,
				}));
		const frames = [look()];
		(document.querySelector('nav a[href="/nutrition"]') as HTMLElement).click();
		const start = performance.now();
		while (performance.now() - start < 700) {
			await new Promise(requestAnimationFrame);
			frames.push(look());
		}
		return frames;
	});
	for (const text of ['undo', 'problem']) {
		const one = seen.flatMap((frame) => frame.filter((message) => message.text === text));
		expect(one.some(({ opacity }) => opacity > 0.05 && opacity < 0.95)).toBe(true);
		expect(Math.min(...one.map(({ words }) => words)), 'the words blink').toBe(1);
		for (const { top } of one) expect(Math.abs(top - (one[0]?.top ?? 0))).toBeLessThanOrEqual(12.1);
	}
	expect(seen.at(-1)).toEqual([]);
});

test('a screen reader hears each message once, also the same one twice', async ({ page }) => {
	await seed(page);
	await page.goto('/workout');
	// It has to be there before the news, or some phones say nothing.
	const region = main(page).getByRole('status');
	await expect(region).toHaveCount(1);
	await expect(region).toHaveText('');
	await region.evaluate((element) => {
		const said: string[] = [];
		Object.assign(window, { said });
		new MutationObserver(() => {
			const text = element.textContent.trim();
			if (text) said.push(text);
		}).observe(element, { childList: true, characterData: true, subtree: true });
	});
	const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
	await removeSet(page);
	await expect.poll(said).toEqual(['Set removed.']);
	await still(page);
	await removeSet(page);
	await expect.poll(said).toEqual(['Set removed.', 'Set removed.']);
	// What is seen is not read a second time.
	const heard = await main(page).ariaSnapshot();
	expect(heard.split('Set removed.').length - 1).toBe(1);
	await expect(region.locator('button, a')).toHaveCount(0);
	await expect(button(page, 'Undo')).toBeVisible();
});

test('a message waiting on the next screen is said there', async ({ page }) => {
	await page.addInitScript(() => {
		const said: string[] = [];
		Object.assign(window, { said });
		new MutationObserver((records) => {
			for (const { target } of records) {
				const region = (target instanceof Element ? target : target.parentElement)?.closest(
					'main [role=status]',
				);
				const text = region?.textContent.trim();
				if (text && said.at(-1) !== text) said.push(text);
			}
		}).observe(document, { childList: true, characterData: true, subtree: true });
	});
	await seed(page);
	await page.goto('/history/past');
	await deleteHere(page, 'Workout options', 'Delete workout');
	await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
		.toEqual(['Workout deleted.']);
});
