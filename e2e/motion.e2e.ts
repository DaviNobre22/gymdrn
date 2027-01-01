import { expect, type Page, test } from '@playwright/test';
import { addDatabase } from './support/database';

const MOST_MOVE_PX = 16;
const MOST_MS = 300;
const WATCH_MS = 700;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

type Frame = {
	at: number;
	path: string;
	title: string;
	left: number;
	opacity: number;
	/** What the screen is made of, top to bottom, without what floats on it. */
	parts: { left: number; opacity: number; onItsOwn: boolean }[];
	skeleton: boolean;
	bar: string;
	toast: number | null;
	tooWide: boolean;
};

declare global {
	interface Window {
		watched: Promise<Frame[]>;
		faintest: number;
		/** Reads from the phone's storage take this long. */
		slowBy: number;
	}
}

/** Records every frame of what `act` sets off. Times count from the first frame of the new screen. */
async function watch(page: Page, act: () => Promise<unknown>): Promise<Frame[]> {
	await page.evaluate((watchMs) => {
		window.watched = new Promise((done) => {
			const frames: Frame[] = [];
			const from = location.pathname;
			let start = 0;
			// Grey shapes, and what takes their place, fade by themselves once the screen is there.
			const known = new Set<Element>();
			const swapped = new Set<Element>();
			let hadShapes = false;
			// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #62
			const look = () => {
				const heading = document.querySelector('h1');
				if (heading && location.pathname !== from) {
					start ||= performance.now();
					let opacity = 1;
					for (let el: Element | null = heading; el; el = el.parentElement) {
						opacity *= Number(getComputedStyle(el).opacity);
					}
					const bar = document.querySelector('.tab-bar')?.getBoundingClientRect();
					const root = document.documentElement;
					const parts = [...document.querySelectorAll('main > :not(.fixed, .message, dialog)')];
					const shapes = document.querySelector('main > [data-skeleton]');
					for (const part of parts) {
						if (part === shapes || (hadShapes && !shapes && !known.has(part))) swapped.add(part);
						known.add(part);
					}
					hadShapes = !!shapes;
					frames.push({
						at: performance.now() - start,
						path: location.pathname,
						title: heading.textContent?.trim() ?? '',
						left: heading.getBoundingClientRect().left,
						opacity,
						parts: parts.map((part) => {
							const { transform, opacity } = getComputedStyle(part);
							return {
								left: new DOMMatrixReadOnly(transform).m41,
								opacity: Number(opacity),
								onItsOwn: swapped.has(part),
							};
						}),
						skeleton: !!document.querySelector('[data-skeleton]'),
						bar: `${bar?.left} ${bar?.top}`,
						toast:
							[...document.querySelectorAll('.message > *')]
								.find((message) => message.checkVisibility({ visibilityProperty: true }))
								?.getBoundingClientRect().left ?? null,
						tooWide: root.scrollWidth > root.clientWidth,
					});
				}
				if (start && performance.now() - start > watchMs) done(frames);
				else requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
	}, WATCH_MS);
	await act();
	return page.evaluate(() => window.watched);
}

/** How far to the right (+) or left (-) of its place the screen came from. */
function cameFrom(frames: Frame[]): number {
	const place = frames.at(-1)?.left ?? 0;
	return frames
		.map(({ left }) => left - place)
		.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
}

const faded = (frames: Frame[]) => frames.some(({ opacity }) => opacity < 0.95);

/** Also what arrives late: it joins the others where they are. */
function expectAsOne(frames: Frame[]) {
	for (const { parts } of frames) {
		for (const part of parts) {
			expect(part.left, 'the screen moves as one').toBeCloseTo(parts[0]?.left ?? 0, 1);
			if (part.onItsOwn) continue;
			expect(part.opacity, 'the screen fades as one').toBeCloseTo(parts[0]?.opacity ?? 0, 1);
		}
	}
	expect(frames.at(-1)?.parts.every(({ left, opacity }) => left === 0 && opacity === 1)).toBe(true);
}

/** What has to hold for every change of screen, however it moves. */
function expectCalm(frames: Frame[]) {
	const last = frames.at(-1);
	expect(last?.opacity).toBe(1);
	expectAsOne(frames);
	for (const frame of frames) {
		expect(frame.bar, 'the tab bar stays where it is').toBe(last?.bar);
		expect(frame.tooWide, 'the page never scrolls sideways').toBe(false);
		if (frame.at > MOST_MS) {
			expect([frame.left, frame.opacity], `settled after ${MOST_MS} ms`).toEqual([last?.left, 1]);
		}
	}
	expect(Math.abs(cameFrom(frames))).toBeLessThanOrEqual(MOST_MOVE_PX);
}

const tab = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name });
const pastRow = (page: Page) => page.getByRole('main').getByRole('link', { name: 'Legs' });
const historyLink = (page: Page) =>
	page.getByRole('main').getByRole('link', { name: 'History', exact: true });
const backLink = (page: Page) => page.getByRole('main').getByRole('link', { name: 'History' });

/** Before the page opens. The reads are slow only once `slowReads` says so. */
async function prepareSlowReads(page: Page) {
	await page.addInitScript(() => {
		window.slowBy = 0;
		const { addEventListener } = IDBRequest.prototype;
		IDBRequest.prototype.addEventListener = function (type: string, listener: unknown) {
			const call = listener as (event: Event) => void;
			const later = (event: Event) => {
				if (window.slowBy) setTimeout(() => call(event), window.slowBy);
				else call(event);
			};
			addEventListener.call(this, type, type === 'success' ? later : call);
		};
	});
}

const slowReads = (page: Page, ms: number) =>
	page.evaluate((ms) => {
		window.slowBy = ms;
	}, ms);

async function openHistory(page: Page, copies = 0) {
	await page.goto('/settings');
	await addDatabase(page);
	await page.evaluate(async (copies) => {
		const db = await gymdrnDatabase.openDatabase();
		const finishedAt = Date.now() - 86_400_000;
		const exerciseId = 'Barbell_Squat';
		const past = {
			...{ id: 'past', name: 'Legs', exerciseIds: [exerciseId] },
			...{ startedAt: finishedAt - 3_600_000, finishedAt },
		};
		const older = Array.from({ length: copies }, (_, index) => {
			const earlier = finishedAt - (index + 1) * 86_400_000;
			return { ...past, id: `older-${index}`, name: 'Push', finishedAt: earlier };
		});
		const numbers = { kind: 'weight' as const, weight: 80, reps: 5, seconds: null };
		await db.save({
			workouts: [past, ...older],
			routines: [
				{ id: 'routine', name: 'Pull', order: 0, exercises: [{ exerciseId, sets: [numbers] }] },
			],
			sets: [
				{
					...{ id: 'past-0', workoutId: 'past', exerciseId, order: 0, kind: 'weight' },
					...{ weight: 80, reps: 5, seconds: null, doneAt: finishedAt - 60_000 },
				},
			],
		});
		db.close();
	}, copies);
	await page.goto('/history');
	await expect(pastRow(page)).toBeVisible();
}

test.describe('with motion', () => {
	test.use({ contextOptions: { reducedMotion: 'no-preference' } });

	test('a screen comes in from the right, and going back from the left', async ({ page }) => {
		await openHistory(page);
		const inwards = await watch(page, () => pastRow(page).tap());
		expect(cameFrom(inwards)).toBeGreaterThan(2);
		expect(faded(inwards)).toBe(true);
		expectCalm(inwards);

		const outwards = await watch(page, () => backLink(page).tap());
		expect(cameFrom(outwards)).toBeLessThan(-2);
		expect(faded(outwards)).toBe(true);
		expectCalm(outwards);
	});

	test('History comes in from its button on Workout, and goes back there', async ({ page }) => {
		await openHistory(page);
		await tab(page, 'Workout').tap();
		for (const way of ['link', 'tab'] as const) {
			await expect(historyLink(page)).toBeVisible();
			await page.waitForTimeout(MOST_MS);
			const inwards = await watch(page, () => historyLink(page).tap());
			await expect(page).toHaveURL('/history');
			expect(cameFrom(inwards)).toBeGreaterThan(2);
			expectCalm(inwards);

			const back = way === 'link' ? page.getByRole('main') : page.getByRole('navigation');
			const outwards = await watch(page, () =>
				back.getByRole('link', { name: 'Workout', exact: true }).tap(),
			);
			await expect(page).toHaveURL('/workout');
			expect(cameFrom(outwards)).toBeLessThan(-2);
			expectCalm(outwards);
		}
	});

	test('the History button is there at once when coming back to Workout', async ({ page }) => {
		await prepareSlowReads(page);
		await openHistory(page);
		await tab(page, 'Workout').tap();
		await historyLink(page).tap();
		await expect(pastRow(page)).toBeVisible();
		await slowReads(page, 1500);
		await page.getByRole('main').getByRole('link', { name: 'Workout', exact: true }).tap();
		await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
		expect(await historyLink(page).isVisible(), 'before the phone has answered').toBe(true);
	});

	test('a tab fades in without moving', async ({ page }) => {
		await page.goto('/settings');
		const frames = await watch(page, () => tab(page, 'Nutrition').tap());
		expect(faded(frames)).toBe(true);
		expect(cameFrom(frames)).toBe(0);
		expectCalm(frames);
	});

	test('a tap on a screen that is still coming in is answered', async ({ page }) => {
		await page.goto('/workout');
		await expect(historyLink(page)).toBeVisible();
		const box = await historyLink(page).boundingBox();
		if (!box) throw new Error('No History button');
		await tab(page, 'Nutrition').tap();
		await expect(page.getByRole('heading', { level: 1, name: 'Nutrition' })).toBeVisible();
		await tab(page, 'Workout').tap();
		await page.waitForFunction(() => document.querySelector('main a[href="/history"]'));
		// Not through the locator, which would wait for the screen to be still.
		const frames = await watch(page, () =>
			page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2),
		);
		await expect(page).toHaveURL('/history');
		expectCalm(frames);
	});

	test('a message on the screen that comes in does not slide in with it', async ({ page }) => {
		await openHistory(page);
		await pastRow(page).tap();
		await page.getByRole('button', { name: 'Workout options' }).tap();
		await page.getByRole('button', { name: 'Delete workout' }).tap();
		const frames = await watch(page, () =>
			page.getByRole('dialog').getByRole('button', { name: 'Yes, delete it' }).tap(),
		);
		const places = frames.flatMap(({ toast }) => (toast === null ? [] : [toast]));
		expect(places.length).toBeGreaterThan(0);
		expect(new Set(places).size).toBe(1);
		expect(faded(frames)).toBe(true);
	});

	// Before the grey shapes, just after they are there, and after the entrance.
	for (const slowBy of [60, 100, 200, 260]) {
		test(`content that takes ${slowBy} ms per read joins the screen`, async ({ page }) => {
			await prepareSlowReads(page);
			await openHistory(page);
			await slowReads(page, slowBy);
			const frames = await watch(page, () => pastRow(page).tap());
			await expect(page.getByRole('main').getByText('Barbell Squat')).toBeVisible();
			expect(cameFrom(frames)).toBeGreaterThan(2);
			expect(frames[0]?.parts.length).toBeLessThan(frames.at(-1)?.parts.length ?? 0);
			if (slowBy >= 200) expect(frames.some(({ skeleton }) => skeleton)).toBe(true);
			expectCalm(frames);
		});
	}

	test('content that lands before the first frame of a slow phone joins the screen', async ({
		page,
		context,
	}) => {
		await openHistory(page, 100);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
		// When it lands varies, so one try could miss it.
		for (let time = 0; time < 4; time++) {
			await tab(page, 'Workout').tap();
			await expect(historyLink(page)).toBeVisible();
			await page.waitForTimeout(MOST_MS);
			expectAsOne(await watch(page, () => historyLink(page).tap()));
		}
	});

	test('going back to the same screen does not end its entrance', async ({ page }) => {
		// As a browser that doesn't say if it moved the screen itself.
		await page.addInitScript(() => {
			Object.defineProperty(PopStateEvent.prototype, 'hasUAVisualTransition', { value: undefined });
		});
		await prepareSlowReads(page);
		await openHistory(page);
		await tab(page, 'Workout').tap();
		await expect(historyLink(page)).toBeVisible();
		await page.waitForTimeout(MOST_MS);
		await slowReads(page, 40);
		await page.evaluate(() => {
			const link = Object.assign(document.createElement('a'), { href: '/history?again' });
			document.body.append(link);
			let clicked = false;
			const look = () => {
				if (location.search) return history.back();
				// Once: a second click could land after going back, and open it again.
				if (location.pathname === '/history' && !clicked) {
					clicked = true;
					link.click();
				}
				requestAnimationFrame(look);
			};
			look();
		});
		const frames = await watch(page, () => historyLink(page).tap());
		await expect(pastRow(page)).toBeVisible();
		expect(new URL(page.url()).search).toBe('');
		const [first, last] = [frames[0]?.parts.length ?? 0, frames.at(-1)?.parts.length ?? 0];
		expect(first, 'the list arrives during the entrance').toBeLessThanOrEqual(last);
		expect(faded(frames)).toBe(true);
		expectCalm(frames);
	});

	test('a second tap on the History button changes nothing', async ({ page }) => {
		await prepareSlowReads(page);
		await openHistory(page);
		await tab(page, 'Workout').tap();
		await expect(historyLink(page)).toBeVisible();
		await page.waitForTimeout(MOST_MS);
		await slowReads(page, 40);
		const box = await historyLink(page).boundingBox();
		if (!box) throw new Error('No History button');
		const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
		const frames = await watch(page, async () => {
			await page.touchscreen.tap(...at);
			await page.touchscreen.tap(...at);
		});
		await expect(pastRow(page)).toBeVisible();
		expect(faded(frames)).toBe(true);
		expectCalm(frames);
	});

	for (const slowBy of [5, 20, 60, 120]) {
		test(`a screen that replaces its loading one after ${slowBy} ms takes over where it is`, async ({
			page,
		}) => {
			await prepareSlowReads(page);
			await openHistory(page);
			await page.goto('/routines/routine');
			const add = page.getByRole('main').getByRole('link', { name: 'Add exercise' });
			await expect(add).toBeVisible();
			await slowReads(page, slowBy);
			const frames = await watch(page, () => add.tap());
			await expect(page.getByRole('searchbox')).toBeVisible();
			expect(cameFrom(frames)).toBeGreaterThan(2);
			expectCalm(frames);
		});
	}

	test('a sheet opened while the screen comes in slides up as always', async ({ page }) => {
		await openHistory(page);
		await page.evaluate(() => {
			window.watched = new Promise((done) => {
				const frames: Frame[] = [];
				// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #62
				const look = () => {
					const options = document.querySelector<HTMLElement>(
						'main [aria-label="Workout options"]',
					);
					const sheet = document.querySelector('dialog[open]');
					if (sheet) {
						const { transform, opacity } = getComputedStyle(sheet);
						const { m41: left, m42: at } = new DOMMatrixReadOnly(transform);
						frames.push({ left, at, opacity: Number(opacity) } as Frame);
					} else if (location.pathname !== '/history') options?.click();
					if (frames.length > 5) done(frames);
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			});
		});
		await pastRow(page).tap();
		const frames = await page.evaluate(() => window.watched);
		expect(frames[0]?.at).toBeGreaterThan(20);
		for (const { left, opacity } of frames) expect([left, opacity]).toEqual([0, 1]);
	});

	test('opening the app shows the screen at once', async ({ page }) => {
		await page.addInitScript(() => {
			window.faintest = 1;
			const look = () => {
				for (const part of document.querySelectorAll('main > *')) {
					if (part.matches('dialog')) continue;
					window.faintest = Math.min(window.faintest, Number(getComputedStyle(part).opacity));
				}
				requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
		await page.goto('/settings');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.waitForTimeout(MOST_MS);
		expect(await page.evaluate(() => window.faintest)).toBe(1);
		// It does see one: a change of screen has it.
		await tab(page, 'Nutrition').tap();
		await expect.poll(() => page.evaluate(() => window.faintest)).toBeLessThan(1);
	});

	// A swipe back on an iPhone already moves the screen. Older browsers don't say if they did.
	for (const [says, value] of [
		['it moved the screen itself', true],
		['nothing about it', undefined],
		['it did not move the screen', false],
	] as const) {
		test(`going back when the browser says ${says}`, async ({ page }) => {
			await page.addInitScript((value) => {
				Object.defineProperty(PopStateEvent.prototype, 'hasUAVisualTransition', {
					get: () => value,
				});
			}, value);
			await openHistory(page);
			await pastRow(page).tap();
			await expect(backLink(page)).toBeVisible();
			await page.waitForTimeout(WATCH_MS);
			const frames = await watch(page, () => page.evaluate(() => history.back()));
			expect(faded(frames)).toBe(value === false);
			expect(cameFrom(frames) < 0).toBe(value === false);
		});
	}
});

test('with reduced motion a screen only fades in', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await openHistory(page);
	const frames = await watch(page, () => pastRow(page).tap());
	expect(faded(frames)).toBe(true);
	expect(cameFrom(frames)).toBe(0);
	expectCalm(frames);
});
