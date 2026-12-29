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
	bar: string;
	toast: number | null;
	tooWide: boolean;
};

declare global {
	interface Window {
		watched: Promise<Frame[]>;
		entrances: number;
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

	test('opening the app shows the screen at once', async ({ page }) => {
		await page.addInitScript(() => {
			window.entrances = 0;
			document.addEventListener('animationstart', ({ target }) => {
				if ((target as Element).closest('main')) window.entrances++;
			});
		});
		await page.goto('/settings');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.waitForTimeout(MOST_MS);
		expect(await page.evaluate(() => window.entrances)).toBe(0);
		// The counter does count: a change of screen has one.
		await tab(page, 'Exercises').tap();
		await expect.poll(() => page.evaluate(() => window.entrances)).toBeGreaterThan(0);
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
