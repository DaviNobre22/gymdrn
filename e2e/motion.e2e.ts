import { expect, type Page, test } from '@playwright/test';
import { addDatabase } from './support/database';

const MOST_MOVE_PX = 16;
const MOST_MS = 300;
const WATCH_MS = 700;

type Frame = {
	at: number;
	path: string;
	title: string;
	left: number;
	opacity: number;
	/** What the screen is made of, top to bottom, without what floats on it. */
	parts: { left: number; opacity: number }[];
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
					frames.push({
						at: performance.now() - start,
						path: location.pathname,
						title: heading.textContent?.trim() ?? '',
						left: heading.getBoundingClientRect().left,
						opacity,
						parts: [...document.querySelectorAll('main > :not(.fixed, dialog)')].map((part) => {
							const { transform, opacity } = getComputedStyle(part);
							return { left: new DOMMatrixReadOnly(transform).m41, opacity: Number(opacity) };
						}),
						skeleton: !!document.querySelector('[data-skeleton]'),
						bar: `${bar?.left} ${bar?.top}`,
						toast: document.querySelector('.toast')?.getBoundingClientRect().bottom ?? null,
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

/** What has to hold for every change of screen, however it moves. */
function expectCalm(frames: Frame[]) {
	const last = frames.at(-1);
	expect(last?.opacity).toBe(1);
	for (const frame of frames) {
		// Also what arrives late: it joins the others where they are.
		for (const part of frame.parts) {
			expect(part.left, 'the screen moves as one').toBeCloseTo(frame.parts[0]?.left ?? 0, 1);
			expect(part.opacity, 'the screen fades as one').toBeCloseTo(frame.parts[0]?.opacity ?? 0, 1);
		}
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
const backLink = (page: Page) => page.getByRole('main').getByRole('link', { name: 'History' });

async function openHistory(page: Page) {
	await page.goto('/settings');
	await addDatabase(page);
	await page.evaluate(async () => {
		const db = await gymdrnDatabase.openDatabase();
		const finishedAt = Date.now() - 86_400_000;
		const exerciseId = 'Barbell_Squat';
		await db.save({
			workouts: [
				{
					...{ id: 'past', name: 'Legs', exerciseIds: [exerciseId] },
					...{ startedAt: finishedAt - 3_600_000, finishedAt },
				},
			],
			sets: [
				{
					...{ id: 'past-0', workoutId: 'past', exerciseId, order: 0, kind: 'weight' },
					...{ weight: 80, reps: 5, seconds: null, doneAt: finishedAt - 60_000 },
				},
			],
		});
		db.close();
	});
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

	test('a tab fades in without moving', async ({ page }) => {
		await page.goto('/settings');
		const frames = await watch(page, () => tab(page, 'Exercises').tap());
		expect(faded(frames)).toBe(true);
		expect(cameFrom(frames)).toBe(0);
		expectCalm(frames);
	});

	test('a tap on a screen that is still coming in is answered', async ({ page }) => {
		await page.goto('/settings');
		await expect(tab(page, 'History')).toBeVisible();
		const box = await tab(page, 'History').boundingBox();
		if (!box) throw new Error('No History tab');
		await tab(page, 'Exercises').tap();
		await page.waitForFunction(() => location.pathname === '/exercises');
		// Not through the locator, which would wait for the screen to be still.
		await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
		await expect(page).toHaveURL('/history');
	});

	test('a message on the screen that comes in stays in its place', async ({ page }) => {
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
			await openHistory(page);
			await page.evaluate((ms) => {
				window.slowBy = ms;
			}, slowBy);
			const frames = await watch(page, () => pastRow(page).tap());
			await expect(page.getByRole('main').getByText('Barbell Squat')).toBeVisible();
			expect(cameFrom(frames)).toBeGreaterThan(2);
			expect(frames[0]?.parts.length).toBeLessThan(frames.at(-1)?.parts.length ?? 0);
			if (slowBy >= 200) expect(frames.some(({ skeleton }) => skeleton)).toBe(true);
			expectCalm(frames);
		});
	}

	test('a sheet opened while the screen comes in slides up as always', async ({ page }) => {
		await openHistory(page);
		await page.evaluate(() => {
			window.watched = new Promise((done) => {
				const frames: Frame[] = [];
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
		await tab(page, 'Exercises').tap();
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
