import { expect, type Locator, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { openPhone, seedFiveYears } from './support/database';
import { messages } from './support/messages';
import { still } from './support/motion';

declare global {
	interface Window {
		alerts: { beeps: number; buzzes: number; contexts: number };
		sound?: AudioContext;
		/** Timers and frames that ran while the page was hidden. */
		ranHidden: number;
		held?: boolean;
		broken?: boolean;
		answered: Promise<number>;
	}
}

const DONE_MS = 100;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer
/** The Dock ignores a second tap this soon after its buttons changed. */
const SETTLE_MS = 450;

const dock = (page: Page) => page.getByRole('region', { name: 'Now', exact: true });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const timer = (page: Page) => dock(page).getByRole('timer', { name: 'Rest left' });
const button = (page: Page, name: string) => dock(page).getByRole('button', { name, exact: true });
const exercise = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const set = (page: Page, name: string, number: number) =>
	exercise(page, name).getByRole('group', { name: `Set ${number}`, exact: true });
const field = (row: Locator, name: string) => row.getByRole('textbox', { name, exact: true });
const done = (row: Locator) => row.getByRole('button', { name: 'Done', exact: true });

async function press(page: Page, name: string) {
	await expect(button(page, name)).toBeVisible();
	await page.waitForTimeout(SETTLE_MS);
	await button(page, name).tap();
}

/** Seconds on the timer. Whole seconds pass while a test runs, so compare with `about`. */
async function left(page: Page): Promise<number> {
	const [minutes = 0, seconds = 0] = (await timer(page).innerText()).split(':').map(Number);
	return minutes * 60 + seconds;
}

async function about(page: Page, seconds: number, slack = 5) {
	const now = await left(page);
	expect(now).toBeLessThanOrEqual(seconds);
	expect(now).toBeGreaterThan(seconds - slack);
}

async function start(page: Page) {
	await page.goto('/workout');
	await page.getByRole('button', { name: 'Start workout' }).tap();
	await expect(page.getByRole('link', { name: 'Add exercise' })).toBeVisible();
}

async function add(page: Page, name: string, count = 1) {
	await page.getByRole('link', { name: 'Add exercise' }).tap();
	await page.getByRole('searchbox', { name: 'Search exercises' }).fill(name);
	await page.getByRole('main').getByRole('listitem').getByText(name, { exact: true }).tap();
	await expect(exercise(page, name)).toBeVisible();
	for (let more = 1; more < count; more++) {
		await exercise(page, name).getByRole('button', { name: 'Add set' }).tap();
		await expect(set(page, name, more + 1)).toBeVisible();
	}
}

/** A workout with 3 sets of pull-ups, the first one done. */
async function resting(page: Page) {
	await start(page);
	await add(page, 'Pullups', 3);
	await field(set(page, 'Pullups', 1), 'Reps').fill('12');
	await done(set(page, 'Pullups', 1)).tap();
	await expect(timer(page)).toBeVisible();
}

/** Skips to the last seconds of a rest just started. They pass for real, as the sound needs. */
async function nearEnd(page: Page) {
	await page.clock.runFor(116_000);
}
const SOON = { timeout: 10_000 };

async function visibility(page: Page, state: 'hidden' | 'visible') {
	await page.evaluate((next) => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => next === 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
	}, state);
}

/** Counts the sounds and buzzes, which a test can't hear or feel. */
async function listen(page: Page) {
	await page.addInitScript(() => {
		window.alerts = { beeps: 0, buzzes: 0, contexts: 0 };
		const { start } = OscillatorNode.prototype;
		OscillatorNode.prototype.start = function (...args) {
			window.alerts.beeps++;
			return start.apply(this, args);
		};
		const Real = window.AudioContext;
		window.AudioContext = class extends Real {
			constructor(options?: AudioContextOptions) {
				super(options);
				window.alerts.contexts++;
				window.sound = this;
			}
		};
		navigator.vibrate = () => {
			window.alerts.buzzes++;
			return true;
		};
	});
}

const alerts = (page: Page) => page.evaluate(() => window.alerts);

/** Holds back, or aborts, the writes of sets after the phone accepted them. */
async function controlWrites(page: Page) {
	await page.addInitScript(() => {
		const { put } = IDBObjectStore.prototype;
		IDBObjectStore.prototype.put = function (...args) {
			const request = put.apply(this, args);
			if (this.name === 'sets' && (window.held || window.broken)) {
				const wait = () => {
					if (window.broken) this.transaction.abort();
					else if (window.held) this.count().onsuccess = wait;
				};
				request.addEventListener('success', wait);
			}
			return request;
		};
	});
}

test('the rest starts with a set done, and can be changed, skipped and started again', async ({
	page,
}) => {
	await resting(page);
	await about(page, 120);
	await press(page, '15 seconds more');
	await about(page, 135);
	await button(page, '15 seconds less').tap();
	await button(page, '15 seconds less').tap();
	await about(page, 105);
	await press(page, 'Skip');
	await expect(timer(page)).toHaveCount(0);
	await expect(dock(page)).toContainText('Set 2 of 3');
	await press(page, 'Restart rest');
	await about(page, 120);
	// A mistake: the set was not done, so there is nothing to rest from.
	await done(set(page, 'Pullups', 1)).tap();
	await expect(timer(page)).toHaveCount(0);
	await expect(dock(page)).toContainText('Set 1 of 3');
	await expect(button(page, 'Restart rest')).toHaveCount(0);
});

test('the time is right after the page was hidden, reloaded or closed', async ({ page }) => {
	await listen(page);
	await page.clock.install();
	await resting(page);
	await visibility(page, 'hidden');
	await page.clock.fastForward(40_000);
	await visibility(page, 'visible');
	await about(page, 80);
	await page.reload();
	await about(page, 80, 8);
	await visibility(page, 'hidden');
	await page.clock.fastForward(200_000);
	await visibility(page, 'visible');
	await expect(timer(page)).toHaveCount(0);
	await expect(dock(page)).toContainText('Set 2 of 3');
	// It ended out of sight: an alert now would only be wrong.
	await expect(page.getByText('Rest over').filter({ visible: true })).toHaveCount(0);
	expect(await alerts(page)).toMatchObject({ beeps: 0, buzzes: 0 });
});

test('the rest goes on after the app is really closed and opened again', async ({ baseURL }) => {
	const phone = await openPhone(baseURL);
	try {
		let { page } = await phone.open();
		await resting(page);
		const before = await left(page);
		const at = Date.now();
		({ page } = await phone.open());
		await page.goto('/workout');
		await expect(timer(page)).toBeVisible();
		const expected = before - (Date.now() - at) / 1000;
		expect(Math.abs((await left(page)) - expected)).toBeLessThan(2);
	} finally {
		await phone.dispose();
	}
});

test('nothing runs while the page is hidden', async ({ page }) => {
	await page.addInitScript(() => {
		window.ranHidden = 0;
		const counted = <T extends unknown[]>(run: unknown) =>
			typeof run !== 'function'
				? run
				: (...args: T) => {
						if (document.visibilityState === 'hidden') window.ranHidden++;
						return run(...args);
					};
		const { setTimeout, setInterval, requestAnimationFrame } = window;
		window.setTimeout = ((run: unknown, ...rest: []) =>
			setTimeout(counted(run) as () => void, ...rest)) as typeof window.setTimeout;
		window.setInterval = ((run: unknown, ...rest: []) =>
			setInterval(counted(run) as () => void, ...rest)) as typeof window.setInterval;
		window.requestAnimationFrame = (run) =>
			requestAnimationFrame(counted(run) as FrameRequestCallback);
	});
	await resting(page);
	// Whatever the taps before it left behind.
	await page.waitForTimeout(1000);
	await visibility(page, 'hidden');
	await page.waitForTimeout(3500);
	expect(await page.evaluate(() => window.ranHidden)).toBe(0);
	await visibility(page, 'visible');
	await about(page, 116, 6);
	const now = await left(page);
	await expect.poll(() => left(page)).toBeLessThan(now);
});

test('the end of the rest is heard, felt and said once', async ({ page }) => {
	await listen(page);
	await page.clock.install();
	await resting(page);
	await expect(page.getByText('Rest over').filter({ visible: true })).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => window.sound?.state)).toBe('suspended');
	await nearEnd(page);
	await expect(timer(page)).toBeVisible();
	expect((await alerts(page)).beeps).toBe(0);
	await expect(timer(page)).toHaveCount(0, SOON);
	await expect(page.locator('[aria-live="polite"]')).toHaveText('Rest over', SOON);
	await expect.poll(() => alerts(page)).toMatchObject({ beeps: 2, buzzes: 1, contexts: 1 });
	// It sleeps between the sounds, so it costs no battery.
	await expect.poll(() => page.evaluate(() => window.sound?.state)).toBe('suspended');
	await expect(button(page, 'Set done')).toBeVisible();
	await page.clock.runFor(60_000);
	expect(await alerts(page)).toMatchObject({ beeps: 2, buzzes: 1 });
	// The next one is announced again.
	await field(set(page, 'Pullups', 2), 'Reps').fill('10');
	await done(set(page, 'Pullups', 2)).tap();
	await expect(timer(page)).toBeVisible();
	await expect(page.locator('[aria-live="polite"]')).toHaveText('');
	await nearEnd(page);
	await expect(page.locator('[aria-live="polite"]')).toHaveText('Rest over', SOON);
	await expect.poll(async () => (await alerts(page)).beeps).toBe(4);
});

test('a phone with no sound still ends the rest', async ({ page }) => {
	const errors: Error[] = [];
	page.on('pageerror', (error) => errors.push(error));
	await page.addInitScript(() => {
		Object.defineProperty(window, 'AudioContext', {
			value: class {
				constructor() {
					throw new Error('no sound');
				}
			},
		});
		Object.defineProperty(navigator, 'vibrate', { value: undefined });
	});
	await page.clock.install();
	await resting(page);
	await nearEnd(page);
	await expect(page.locator('[aria-live="polite"]')).toHaveText('Rest over', SOON);
	await expect(button(page, 'Set done')).toBeVisible();
	expect(errors).toEqual([]);
});

test('the end of the rest shows on the other screens too', async ({ page }) => {
	await listen(page);
	await page.clock.install();
	await resting(page);
	await page.getByRole('button', { name: 'Go to another screen' }).tap();
	await page.getByRole('dialog', { name: 'Go to' }).getByRole('link', { name: 'History' }).tap();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('History');
	await nearEnd(page);
	const link = page.getByRole('link', { name: 'Go to workout' });
	await expect(link).toBeVisible(SOON);
	await expect.poll(async () => (await alerts(page)).beeps).toBe(2);
	await still(page);
	const [message, bar] = [await link.boundingBox(), await tabs(page).boundingBox()];
	expect(message?.height).toBeGreaterThanOrEqual(48);
	expect((message?.y ?? 0) + (message?.height ?? 0)).toBeLessThan(bar?.y ?? 0);
	const { violations } = await scan(page);
	expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
	await link.tap();
	await expect(dock(page)).toContainText('Set 2 of 3');
	await expect(link).toHaveCount(0);
});

test('the end of the rest never covers another message', async ({ page }) => {
	await page.goto('/settings');
	await seedFiveYears(page);
	await page.clock.install();
	await resting(page);
	await page.goto('/history');
	await page.getByRole('main').getByRole('listitem').getByRole('link').first().tap();
	await page.getByRole('button', { name: 'Workout options' }).tap();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Delete workout' }).tap();
	await dialog.getByRole('button', { name: 'Yes, delete it' }).tap();
	const deleted = messages(page).filter({ hasText: 'Workout deleted.' });
	await expect(deleted).toBeVisible();
	// The rest now ends while that message is still there, however slow the steps above were.
	await page.evaluate(() => {
		const rest = JSON.parse(localStorage.getItem('rest') ?? '');
		localStorage.setItem('rest', JSON.stringify({ ...rest, endsAt: Date.now() + 2000 }));
	});
	await visibility(page, 'visible');
	const over = page.getByRole('complementary', { name: 'Rest over' });
	await expect(over).toBeVisible(SOON);
	await still(page);
	await expect(deleted).toBeInViewport({ ratio: 1 });
	const [message, other] = [await over.boundingBox(), await deleted.boundingBox()];
	expect((message?.y ?? 0) + (message?.height ?? 0)).toBeLessThan(other?.y ?? 0);
});

test('the Dock always has the next thing to do', async ({ page }) => {
	await start(page);
	// Nothing in it yet: the way to add the first exercise is here, and only here.
	await expect(dock(page).getByRole('link', { name: 'Add exercise' })).toBeVisible();
	await expect(page.getByRole('main')).toContainText('No exercises yet.');
	await still(page);
	const height = (await dock(page).boundingBox())?.height;
	expect(height).toBe(72);
	const same = async () => {
		await still(page);
		expect((await dock(page).boundingBox())?.height).toBe(height);
	};

	await add(page, 'Barbell Squat', 2);
	await add(page, 'Plank');
	await expect(dock(page)).toContainText('Set 1 of 2');
	await expect(dock(page)).toContainText('— kg × —');
	await same();
	const squat = set(page, 'Barbell Squat', 1);
	await expect(squat).toHaveAttribute('aria-current', 'step');
	await expect(page.locator('[aria-current="step"]')).toHaveCount(1);
	// With a number missing it takes you to it, as the check in the row does.
	await field(squat, 'Weight (kg)').fill('82.5');
	await press(page, 'Set done');
	await expect(field(squat, 'Reps')).toBeFocused();
	await expect(done(squat)).toHaveAttribute('aria-pressed', 'false');
	await field(squat, 'Reps').fill('8');
	await expect(dock(page)).toContainText('82.5 kg × 8');
	await press(page, 'Set done');
	await expect(done(squat)).toHaveAttribute('aria-pressed', 'true');
	await expect(timer(page)).toBeVisible();
	await same();

	// The next one takes the numbers of the last, as its row offers.
	await press(page, 'Skip');
	await expect(set(page, 'Barbell Squat', 2)).toHaveAttribute('aria-current', 'step');
	await expect(dock(page)).toContainText('Set 2 of 2');
	await expect(dock(page)).toContainText('82.5 kg × 8');
	await press(page, 'Set done');
	await expect(done(set(page, 'Barbell Squat', 2))).toHaveAttribute('aria-pressed', 'true');
	await press(page, 'Skip');
	const plank = set(page, 'Plank', 1);
	await expect(plank).toHaveAttribute('aria-current', 'step');
	await expect(plank).toBeInViewport({ ratio: 1 });
	await field(plank, 'Minutes').fill('1');
	await field(plank, 'Seconds').fill('30');
	await expect(dock(page)).toContainText('1:30');
	await press(page, 'Set done');
	await expect(timer(page)).toBeVisible();
	await press(page, 'Skip');

	await expect(page.locator('[aria-current="step"]')).toHaveCount(0);
	await same();
	await press(page, 'Finish workout');
	const sheet = page.getByRole('dialog', { name: 'Finish workout?' });
	await expect(sheet).toContainText('3 sets done.');
	await sheet.getByRole('button', { name: 'Finish workout' }).tap();
	await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
	await expect(dock(page)).toHaveCount(0);
	await expect(tabs(page)).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem('rest'))).toBeNull();
});

test('a double tap never skips a rest or logs a set', async ({ page }) => {
	await resting(page);
	await field(set(page, 'Pullups', 2), 'Reps').fill('10');
	const twice = async (name: string) => {
		await expect(button(page, name)).toBeVisible();
		await page.waitForTimeout(SETTLE_MS);
		const box = await button(page, name).boundingBox();
		const [x, y] = [(box?.x ?? 0) + (box?.width ?? 0) - 20, (box?.y ?? 0) + 24];
		await page.touchscreen.tap(x, y);
		await page.waitForTimeout(120);
		await page.touchscreen.tap(x, y);
		await page.waitForTimeout(400);
	};
	await twice('Skip');
	await expect(done(set(page, 'Pullups', 2))).toHaveAttribute('aria-pressed', 'false');
	await expect(button(page, 'Set done')).toBeVisible();
	await twice('Set done');
	await expect(done(set(page, 'Pullups', 2))).toHaveAttribute('aria-pressed', 'true');
	await expect(timer(page)).toBeVisible();
});

test('no extra tap or key lands on what took a button’s place', async ({ page }) => {
	await resting(page);
	const second = done(set(page, 'Pullups', 2));
	await field(set(page, 'Pullups', 2), 'Reps').fill('10');
	await page.waitForTimeout(SETTLE_MS);
	await button(page, 'Skip').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(300);
	await expect(second).toHaveAttribute('aria-pressed', 'false');
	// A key held down.
	await press(page, 'Restart rest');
	await page.waitForTimeout(SETTLE_MS);
	await button(page, 'Skip').focus();
	await page.keyboard.down('Enter');
	for (let repeat = 0; repeat < 12; repeat++) {
		await page.waitForTimeout(50);
		await page.keyboard.down('Enter');
	}
	await page.keyboard.up('Enter');
	await page.waitForTimeout(200);
	await expect(second).toHaveAttribute('aria-pressed', 'false');
	await expect(button(page, 'Set done')).toBeVisible();

	// One too many on the way to zero.
	await press(page, 'Restart rest');
	await page.waitForTimeout(SETTLE_MS);
	const less = await button(page, '15 seconds less').boundingBox();
	const [x, y] = [(less?.x ?? 0) + 24, (less?.y ?? 0) + 24];
	for (let tap = 0; tap < 9; tap++) await page.touchscreen.tap(x, y);
	await expect(button(page, 'Set done')).toBeVisible();
	await page.waitForTimeout(300);
	await expect(timer(page)).toHaveCount(0);

	// The Dock is under the sheet that closes.
	await page.waitForTimeout(SETTLE_MS);
	const main = await button(page, 'Set done').boundingBox();
	await page.getByRole('button', { name: 'Options for set 3' }).tap();
	const remove = page.getByRole('button', { name: 'Remove set' });
	await expect(remove).toBeVisible();
	await page.waitForTimeout(400);
	await remove.tap();
	await page.waitForTimeout(80);
	await page.touchscreen.tap((main?.x ?? 0) + 40, (main?.y ?? 0) + 24);
	await page.waitForTimeout(300);
	await expect(second).toHaveAttribute('aria-pressed', 'false');
});

test('a tap meant for the tab bar never lands on the Dock that replaces it', async ({ page }) => {
	await start(page);
	await add(page, 'Pullups', 2);
	await field(set(page, 'Pullups', 1), 'Reps').fill('10');
	// On the phone before the reload, or there would be nothing to mark.
	const isSaved = () =>
		page.evaluate(
			() =>
				new Promise<boolean>((resolve) => {
					const opening = indexedDB.open('gymdrn');
					opening.onsuccess = () => {
						const db = opening.result;
						const rows = db.transaction('sets').objectStore('sets').getAll();
						rows.onsuccess = () => {
							db.close();
							resolve(rows.result.some(({ reps }) => reps === 10));
						};
					};
				}),
		);
	await expect.poll(isSaved).toBe(true);
	await page.addInitScript(() => {
		const observer = new MutationObserver(() => {
			const buttons = document.querySelectorAll<HTMLElement>('section.glass button');
			const main = [...buttons].at(-1);
			if (!main) return;
			observer.disconnect();
			setTimeout(() => {
				main.click();
				document.documentElement.dataset.tapped = 'yes';
			}, 60);
		});
		observer.observe(document, { childList: true, subtree: true });
	});
	await page.reload();
	await expect(page.locator('html[data-tapped]')).toHaveCount(1);
	await page.waitForTimeout(300);
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'false');
	await press(page, 'Set done');
	await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
});

test('the next set comes into view after "Set done" in the Dock', async ({ page }) => {
	await page.setViewportSize({ width: 412, height: 480 });
	await start(page);
	await add(page, 'Pullups', 10);
	await field(set(page, 'Pullups', 1), 'Reps').fill('5');
	for (const from of ['top', 'bottom'] as const) {
		const number = from === 'top' ? 1 : 2;
		await page.evaluate((top) => scrollTo(0, top ? 0 : 9999), from === 'top');
		await press(page, 'Set done');
		await expect(done(set(page, 'Pullups', number))).toHaveAttribute('aria-pressed', 'true');
		const next = set(page, 'Pullups', number + 1);
		const clear = async () => {
			const [row, bar] = [await next.boundingBox(), await dock(page).boundingBox()];
			return !!row && !!bar && row.y >= 0 && row.y + row.height <= bar.y;
		};
		await expect.poll(clear).toBe(true);
		await press(page, 'Skip');
	}
});

test('numbers that could not be saved do not offer to mark the set', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups');
	await page.evaluate(() => {
		window.broken = true;
	});
	const row = set(page, 'Pullups', 1);
	await field(row, 'Reps').fill('12');
	await expect(row.getByRole('alert')).toBeVisible();
	await expect(button(page, 'Set done')).toBeVisible();
	await expect(button(page, 'Try again')).toHaveCount(0);
});

test('the Dock says when a set is being saved, and when it could not be', async ({ page }) => {
	await controlWrites(page);
	await start(page);
	await add(page, 'Pullups', 2);
	const row = set(page, 'Pullups', 1);
	await field(row, 'Reps').fill('12');
	await page.waitForTimeout(200);
	await page.evaluate(() => {
		window.held = true;
	});
	await page.waitForTimeout(SETTLE_MS);
	await button(page, 'Set done').focus();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Saving…')).toBeDisabled();
	await expect(button(page, 'Saving…')).toBeFocused();
	await expect(timer(page)).toHaveCount(0);
	await page.evaluate(() => {
		window.broken = true;
	});
	await expect(dock(page)).toContainText('Not saved');
	await expect(done(row)).toHaveAttribute('aria-pressed', 'false');
	await page.evaluate(() => {
		window.held = false;
		window.broken = false;
	});
	await press(page, 'Try again');
	await expect(done(row)).toHaveAttribute('aria-pressed', 'true');
	await expect(timer(page)).toBeVisible();
	await expect(dock(page)).not.toContainText('Not saved');
});

test('the Dock and the tab bar take turns, and the workout is never lost', async ({ page }) => {
	await page.addInitScript(() => {
		const check = () => {
			const both = document.querySelector('nav.glass') && document.querySelector('section.glass');
			if (both) document.documentElement.dataset.both = 'yes';
		};
		new MutationObserver(check).observe(document, { childList: true, subtree: true });
	});
	await resting(page);
	await expect(tabs(page)).toHaveCount(0);
	for (const name of ['Today', 'Nutrition', 'Exercises', 'History', 'Settings']) {
		const opener = page.getByRole('button', { name: 'Go to another screen' });
		await opener.tap();
		const sheet = page.getByRole('dialog', { name: 'Go to' });
		await expect(sheet).toContainText('Your workout stays open.');
		await sheet.getByRole('link', { name, exact: true }).tap();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
		await expect(dock(page)).toHaveCount(0);
		// The page scrolls again after the sheet.
		expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
		await tabs(page).getByRole('link', { name: 'Workout', exact: true }).tap();
		await expect(timer(page)).toBeVisible();
		await expect(tabs(page)).toHaveCount(0);
		await expect(done(set(page, 'Pullups', 1))).toHaveAttribute('aria-pressed', 'true');
	}
	await page.reload();
	await expect(timer(page)).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.dataset.both)).toBeUndefined();
});

test('the tab bar stays put when there is no workout', async ({ page }) => {
	await page.goto('/workout');
	await expect(tabs(page)).toBeVisible();
	await page.evaluate(() => {
		const nav = document.querySelector('nav');
		new MutationObserver(() => {
			if (!nav?.isConnected) document.documentElement.dataset.gone = 'yes';
		}).observe(document.body, { childList: true, subtree: true });
	});
	for (const name of ['Nutrition', 'Workout', 'History', 'Workout', 'Today']) {
		const from = name === 'History' ? page.getByRole('main') : tabs(page);
		await from.getByRole('link', { name, exact: true }).tap();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
	}
	expect(await page.evaluate(() => document.documentElement.dataset.gone)).toBeUndefined();
});

test('the tab bar comes when the workout is slow to open', async ({ page }) => {
	await page.addInitScript(() => {
		// Never answers.
		const { open } = IDBFactory.prototype;
		IDBFactory.prototype.open = function () {
			const request = open.call(this, 'never');
			for (const type of ['upgradeneeded', 'success']) {
				request.addEventListener(type, (event) => event.stopImmediatePropagation());
			}
			return request;
		};
	});
	await page.goto('/workout');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(tabs(page)).toBeVisible();
	await expect(page.locator('[data-skeleton]')).toBeVisible();
});

test('the keyboard keeps its place in the Dock', async ({ page }) => {
	await resting(page);
	await page.waitForTimeout(SETTLE_MS);
	await button(page, 'Skip').focus();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Set done')).toBeFocused();
	await page.waitForTimeout(SETTLE_MS);
	await field(set(page, 'Pullups', 2), 'Reps').fill('9');
	await button(page, 'Set done').focus();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Skip')).toBeFocused();
});

test('the rest between sets is chosen in Settings', async ({ page }) => {
	await page.goto('/settings');
	const choice = page.getByRole('group', { name: 'Rest between sets' });
	await expect(choice.getByRole('radio', { name: '2:00' })).toBeChecked();
	await choice.getByText('3:00', { exact: true }).tap();
	await page.reload();
	await expect(choice.getByRole('radio', { name: '3:00' })).toBeChecked();
	await resting(page);
	await about(page, 180);
	// Only the rest that is running.
	await press(page, '15 seconds more');
	await press(page, 'Skip');
	await press(page, 'Restart rest');
	await about(page, 180);
});

test('only the line of the Dock moves, and not with reduced motion', async ({ page }) => {
	await resting(page);
	const moving = () =>
		dock(page).evaluate(
			(element) =>
				[...element.querySelectorAll('*')].filter((child) => {
					const { transitionDuration, transitionProperty, animationName } = getComputedStyle(child);
					const moves =
						/transform|all/.test(transitionProperty) && /[1-9]/.test(transitionDuration);
					return !child.closest('button, a') && (moves || animationName !== 'none');
				}).length,
		);
	expect(await moving()).toBe(1);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	expect(await moving()).toBe(0);
});

for (const [locale, text] of [
	['en-US', { go: 'Start workout', add: 'Add exercise', done: 'Done', now: 'Now', skip: 'Skip' }],
	[
		'pt-BR',
		{
			go: 'Começar treino',
			add: 'Adicionar exercício',
			done: 'Feita',
			now: 'Agora',
			skip: 'Pular',
		},
	],
] as const) {
	test.describe(`at 360px in ${locale}`, () => {
		test.use({ locale, viewport: { width: 360, height: 740 } });

		for (const colorScheme of ['light', 'dark'] as const) {
			test(`the Dock fits and is accessible in the ${colorScheme} theme`, async ({ page }) => {
				await page.emulateMedia({ colorScheme });
				await controlWrites(page);
				await page.goto('/workout');
				await page.getByRole('button', { name: text.go }).tap();
				const bar = page.getByRole('region', { name: text.now, exact: true });
				const check = async (where: string) => {
					const { violations } = await scan(page);
					expect(violations.map(({ id, nodes }) => `${where} ${id}: ${nodes[0]?.html}`)).toEqual(
						[],
					);
					expect((await bar.boundingBox())?.height, where).toBe(72);
					const cut = await bar.evaluate((element) => {
						const edge = element.getBoundingClientRect();
						return [...element.querySelectorAll<HTMLElement>('*')]
							.filter((child) => {
								const box = child.getBoundingClientRect();
								const isOut = box.right > edge.right + 0.5 || box.left < edge.left - 0.5;
								return isOut || child.scrollWidth > child.clientWidth + 1;
							})
							.filter(
								(child) =>
									getComputedStyle(child).display !== 'inline' && !child.matches('.sr-only'),
							)
							.map((child) => child.outerHTML.slice(0, 120));
					});
					expect(cut, where).toEqual([]);
					for (const target of await bar.locator('a, button').all()) {
						const box = await target.boundingBox();
						expect(box?.height, where).toBeGreaterThanOrEqual(48);
						expect(box?.width, where).toBeGreaterThanOrEqual(48);
					}
				};
				await check('empty');
				await page.getByRole('link', { name: text.add }).tap();
				await page.getByRole('searchbox').fill('barbell squat');
				await page.getByRole('main').getByRole('listitem').first().tap();
				const row = page.locator('main fieldset').first();
				await expect(row).toBeVisible();
				await row.locator('input').nth(0).fill('102.5');
				await row.locator('input').nth(1).fill('12');
				await expect(bar).toContainText(locale === 'pt-BR' ? '102,5 kg × 12' : '102.5 kg × 12');
				await check('a set');
				await row.getByRole('button', { name: text.done, exact: true }).tap();
				await expect(bar.getByRole('timer')).toBeVisible();
				await page.waitForTimeout(SETTLE_MS);
				await bar.getByRole('button', { name: /^15 (seconds more|segundos a mais)$/ }).tap();
				// The widest it gets.
				for (let tap = 0; tap < 35; tap++) {
					await bar.getByRole('button', { name: /^15 (seconds more|segundos a mais)$/ }).click();
				}
				await expect(bar.getByRole('timer')).toHaveText(/^1[01]:\d\d$/);
				await check('resting');
				await page.waitForTimeout(SETTLE_MS);
				await bar.getByRole('button', { name: text.skip }).tap();
				await expect(bar.getByRole('timer')).toHaveCount(0);
				await check('all done');
				await page.locator('main section').getByRole('button').last().tap();
				await expect(page.locator('main fieldset')).toHaveCount(2);
				await check('a set after a rest');
				await page.waitForTimeout(SETTLE_MS);
				await page.evaluate(() => {
					window.held = true;
				});
				await bar.getByRole('button').last().tap();
				await expect(bar.getByRole('button', { name: /^(Saving|Salvando)…$/ })).toBeVisible();
				await check('saving');
				await page.evaluate(() => {
					window.broken = true;
				});
				await expect(bar).toContainText(/Not saved|Não foi salva/);
				await check('not saved');
			});
		}
	});
}

test('"Set done" in the Dock answers in under 100 ms, the first time too', async ({
	page,
	context,
}) => {
	await start(page);
	await add(page, 'Pullups', 5);
	for (let number = 1; number <= 5; number++) {
		await field(set(page, 'Pullups', number), 'Reps').fill('10');
	}
	// Opened again, so that the first tap of all is "Set done".
	await page.reload();
	await expect(button(page, 'Set done')).toBeVisible();
	const cdp = await context.newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
	const times: number[] = [];
	for (let number = 1; number <= 5; number++) {
		await page.waitForTimeout(SETTLE_MS);
		await button(page, 'Set done').evaluate((element) => {
			window.answered = new Promise((resolve) => {
				element.addEventListener(
					'click',
					(event) => {
						const observer = new MutationObserver(() => {
							if (!document.querySelector('[role="timer"]')) return;
							observer.disconnect();
							requestAnimationFrame(() => {
								// Runs right after this frame's layout and paint.
								const { port1, port2 } = new MessageChannel();
								port1.onmessage = () => resolve(performance.now() - event.timeStamp);
								port2.postMessage(null);
							});
						});
						observer.observe(document.body, { childList: true, subtree: true });
					},
					{ capture: true, once: true },
				);
			});
		});
		await button(page, 'Set done').tap();
		times.push(await page.evaluate(() => window.answered));
		await press(page, 'Skip');
	}
	console.log(`"Set done" in the Dock: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`);
	const [first = Number.POSITIVE_INFINITY] = times;
	const median = [...times].sort((a, b) => a - b)[2] ?? Number.POSITIVE_INFINITY;
	expect(median).toBeLessThan(DONE_MS);
	expect(first).toBeLessThan(DONE_MS);
});
