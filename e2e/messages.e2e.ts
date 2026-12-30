import { expect, type Page, test } from '@playwright/test';
import { still } from './support/motion';
import { seed } from './support/places';

const MOST_MOVE_PX = 16;
const MOST_MS = 300;
/** Messages stay 8 seconds. Here they stay this long, so the tests don't wait. */
const STAY_MS = 1200;
const UNDO_MS = 8000;

type Message = { text: string; opacity: number; top: number };
type Frame = {
	at: number;
	path: string;
	screens: number;
	/** Where the page is, as seen: scrolling and content that moves both change it. */
	page: number;
	messages: Message[];
	bars: { name: string; top: number; bottom: number; contents: number }[];
};

declare global {
	interface Window {
		seen: Frame[];
		pressed?: string;
	}
}

/** Keeps every frame from now on, for `ms`. */
async function record(page: Page, act: () => Promise<unknown>, ms: number): Promise<Frame[]> {
	await page.evaluate(() => {
		const frames: Frame[] = [];
		window.seen = frames;
		const start = performance.now();
		const opacityOf = (element: Element) => {
			let opacity = 1;
			for (let el: Element | null = element; el; el = el.parentElement) {
				opacity *= Number(getComputedStyle(el).opacity);
			}
			return opacity;
		};
		const look = () => {
			if (window.seen !== frames) return;
			const glass = [...document.querySelectorAll<HTMLElement>('.glass')].filter((element) =>
				element.checkVisibility({ visibilityProperty: true }),
			);
			const isBar = (element: Element) => element.matches('nav, section, .draft-bar');
			frames.push({
				at: performance.now() - start,
				path: location.pathname,
				screens: document.querySelectorAll('main').length,
				page: document.querySelector('main')?.getBoundingClientRect().top ?? 0,
				messages: glass
					.filter((element) => !isBar(element))
					.map((element) => ({
						text: element.textContent,
						opacity: opacityOf(element),
						top: element.getBoundingClientRect().top,
					})),
				bars: glass.filter(isBar).map((bar) => {
					const { top, bottom } = bar.getBoundingClientRect();
					const first = bar.firstElementChild ?? bar;
					return { name: bar.localName, top, bottom, contents: opacityOf(first) };
				}),
			});
			requestAnimationFrame(look);
		};
		requestAnimationFrame(look);
	});
	await act();
	await page.waitForTimeout(ms);
	return page.evaluate(() => {
		const { seen } = window;
		window.seen = [];
		return seen;
	});
}

/** One message through the frames in which it can be seen. */
const only = (frames: Frame[], text: string) =>
	frames.flatMap(({ at, messages }) =>
		messages.filter((one) => one.text.includes(text)).map((one) => ({ at, ...one })),
	);

const partly = (seen: { opacity: number }[]) =>
	seen.filter(({ opacity }) => opacity > 0.02 && opacity < 0.98);

/** It fades and rises to its place, and is soon there. */
function expectArrives(seen: (Message & { at: number })[], moves = true) {
	expect(partly(seen).length, 'it fades in').toBeGreaterThan(0);
	const place = seen.at(-1);
	const from = Math.max(...seen.map(({ top }) => top - (place?.top ?? 0)));
	const highest = Math.min(...seen.map(({ top }) => top - (place?.top ?? 0)));
	if (moves) expect(from, 'it comes from below').toBeGreaterThan(1);
	else expect(from).toBeCloseTo(0, 1);
	expect(from).toBeLessThanOrEqual(MOST_MOVE_PX);
	expect(highest).toBeCloseTo(0, 1);
	expect(place?.opacity).toBe(1);
	for (const { at, opacity, top } of seen) {
		if (at > (seen[0]?.at ?? 0) + MOST_MS) expect([opacity, top]).toEqual([1, place?.top]);
	}
}

/** It fades away near its place, and is soon gone. */
function expectLeaves(frames: Frame[], text: string, moves = true) {
	const seen = only(frames, text);
	const full = seen.filter(({ opacity }) => opacity >= 0.98).at(-1);
	const after = seen.filter(({ at }) => at > (full?.at ?? 0));
	expect(partly(after).length, 'it fades out').toBeGreaterThan(0);
	expect((after.at(-1)?.at ?? 0) - (full?.at ?? 0)).toBeLessThan(MOST_MS);
	for (const { top } of after) {
		const moved = top - (full?.top ?? 0);
		expect(Math.abs(moved)).toBeLessThanOrEqual(moves ? MOST_MOVE_PX : 0.1);
	}
	expect(only(frames.slice(-1), text), 'it is gone').toEqual([]);
}

async function shortMessages(page: Page) {
	await page.addInitScript(
		([usual, stay]) => {
			const { setTimeout } = window;
			window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) =>
				setTimeout(run, ms === usual ? stay : ms, ...rest)) as typeof window.setTimeout;
		},
		[UNDO_MS, STAY_MS],
	);
}

const main = (page: Page) => page.getByRole('main');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const tab = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name });
const squats = (page: Page) => main(page).getByRole('region', { name: 'Barbell Squat' });

/** The three screens with Undo: how to open the sheet of the nth set, and how many there are. */
const SCREENS = [
	{
		name: 'the open workout',
		path: '/',
		sets: (page: Page) => squats(page).getByRole('button', { name: /^Options for set/ }),
	},
	{
		name: 'a past workout',
		path: '/history/past',
		sets: (page: Page) => squats(page).getByRole('button', { name: /80 kg/ }),
	},
	{
		name: 'a routine',
		path: '/routines/routine',
		sets: (page: Page) =>
			main(page)
				.getByRole('region', { name: 'Barbell Squat' })
				.getByRole('button', { name: /× \d/ }),
	},
];
type Place = (typeof SCREENS)[number];

async function show(page: Page, { path, sets }: Place) {
	await shortMessages(page);
	await seed(page);
	await page.goto(path);
	await expect(sets(page)).toHaveCount(3);
}

async function openSheet(page: Page, { sets }: Place) {
	await sets(page).first().tap();
	await expect(page.getByRole('button', { name: 'Remove set' })).toBeVisible();
	await still(page);
}

async function remove(page: Page, place: Place) {
	await openSheet(page, place);
	await page.getByRole('button', { name: 'Remove set' }).tap();
}

/**
 * In the first frame in which the message is partly there, after having been fully there if it is
 * `leaving`: taps what a finger on Undo would hit, or the button called `other`.
 */
async function tapHalfway(
	page: Page,
	{ leaving, other, times = 1 }: { leaving: boolean; other?: string; times?: number },
) {
	await page.evaluate(
		({ leaving, other, times }) => {
			window.pressed = undefined;
			const buttons = (name: string) =>
				[...document.querySelectorAll('button')].filter(
					(button) =>
						button.checkVisibility({ visibilityProperty: true }) &&
						button.textContent.trim() === name,
				);
			let wasThere = !leaving;
			const look = () => {
				const button = buttons('Undo').find((one) => one.closest('.glass'));
				const opacity = Number(
					button && getComputedStyle(button.closest('.glass') as Element).opacity,
				);
				if (button && opacity === 1) wasThere = true;
				if (button && wasThere && opacity > 0.05 && opacity < 0.95) {
					const { left, top, width, height } = button.getBoundingClientRect();
					for (let time = 0; time < times; time++) {
						const hit = other
							? buttons(other)[0]
							: document
									.elementFromPoint(left + width / 2, top + height / 2)
									?.closest<HTMLElement>('button, a');
						hit?.click();
						window.pressed ??= hit?.textContent.trim() ?? 'nothing';
					}
				} else requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		},
		{ leaving, other, times },
	);
}

const tapped = (page: Page) => page.evaluate(() => window.pressed);

/** A rest of no workout in particular, that ends in `ms`. */
async function endRestIn(page: Page, ms: number) {
	await page.evaluate((ms) => {
		const rest = { workoutId: 'other', setId: 'other', endsAt: Date.now() + ms, total: 120_000 };
		localStorage.setItem('rest', JSON.stringify(rest));
		document.dispatchEvent(new Event('visibilitychange'));
	}, ms);
}

async function deletePast(page: Page) {
	await page.getByRole('button', { name: 'Workout options' }).tap();
	await page.getByRole('button', { name: 'Delete workout' }).tap();
	await still(page);
	await page.getByRole('dialog').getByRole('button', { name: 'Yes, delete it' }).tap();
}

test.describe('with motion', () => {
	test.use({ contextOptions: { reducedMotion: 'no-preference' } });

	for (const place of SCREENS) {
		test.describe(`in ${place.name}`, () => {
			test('the Undo message comes and goes smoothly', async ({ page }) => {
				await show(page, place);
				const arriving = await record(page, () => remove(page, place), 700);
				expectArrives(only(arriving, 'Undo'));
				const leaving = await record(page, async () => {}, STAY_MS + 300);
				expectLeaves(leaving, 'Undo');
				await expect(place.sets(page)).toHaveCount(2);
			});

			for (const leaving of [false, true]) {
				test(`Undo works while it ${leaving ? 'leaves' : 'arrives'}`, async ({ page }) => {
					await show(page, place);
					await openSheet(page, place);
					await tapHalfway(page, { leaving });
					await page.getByRole('button', { name: 'Remove set' }).tap();
					await expect.poll(() => tapped(page)).toBe('Undo');
					await expect(place.sets(page)).toHaveCount(3);
					await expect(undo(page)).toHaveCount(0);
					await expect(main(page).getByRole('alert')).toHaveCount(0);
				});
			}

			test('a second tap on Undo does no harm', async ({ page }) => {
				await show(page, place);
				await remove(page, place);
				await expect(undo(page)).toBeVisible();
				await still(page);
				const box = await undo(page).boundingBox();
				if (!box) throw new Error('No Undo');
				const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
				await page.touchscreen.tap(...at);
				await page.touchscreen.tap(...at);
				await expect(place.sets(page)).toHaveCount(3);
				await page.waitForTimeout(MOST_MS);
				await expect(main(page).getByRole('alert')).toHaveCount(0);
				await expect(undo(page)).toHaveCount(0);
			});

			test('a second message turns the first one around', async ({ page }) => {
				await show(page, place);
				await remove(page, place);
				await expect(undo(page)).toBeVisible();
				await openSheet(page, place);
				await tapHalfway(page, { leaving: true, other: 'Remove set' });
				const frames = await record(
					page,
					() => expect.poll(() => tapped(page)).toBe('Remove set'),
					700,
				);
				await expect(place.sets(page)).toHaveCount(1);
				const seen = only(frames, 'Undo');
				expect(partly(seen).length).toBeGreaterThan(0);
				expect(seen.length, 'it is there all the time').toBe(frames.length);
				expect(Math.max(...frames.map(({ messages }) => messages.length))).toBe(1);
				expect(seen.at(-1)?.opacity).toBe(1);
				await undo(page).tap();
				await expect(place.sets(page)).toHaveCount(2);
			});

			test('a second message stays its whole time, whenever the first came', async ({ page }) => {
				await show(page, place);
				await remove(page, place);
				await expect(undo(page)).toBeVisible();
				await page.waitForTimeout(STAY_MS / 2);
				await remove(page, place);
				await expect(place.sets(page)).toHaveCount(1);
				// Past the end of the first one, and before its own.
				const frames = await record(page, async () => {}, STAY_MS * 0.8);
				expect(only(frames, 'Undo').length).toBe(frames.length);
				await undo(page).tap();
				await expect(place.sets(page)).toHaveCount(2);
			});

			test('the end of the page stays where it is when the message goes', async ({ page }) => {
				await show(page, place);
				await remove(page, place);
				await expect(undo(page)).toBeVisible();
				await expect(page.locator('dialog:visible')).toHaveCount(0);
				await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
				const frames = await record(page, async () => {}, STAY_MS + 300);
				expect(only(frames.slice(-1), 'Undo')).toEqual([]);
				expect(new Set(frames.slice(1).map(({ page }) => Math.round(page))).size).toBe(1);
			});
		});
	}

	test('"Workout deleted." comes and goes smoothly', async ({ page }) => {
		await shortMessages(page);
		await seed(page);
		await page.goto('/history/past');
		const frames = await record(page, () => deletePast(page), 700);
		expectArrives(only(frames, 'Workout deleted.'));
		expectLeaves(await record(page, async () => {}, STAY_MS), 'Workout deleted.');
	});

	test('a message fades out when its screen is left, and holds nothing back', async ({ page }) => {
		await seed(page);
		await page.goto('/history/past');
		await deletePast(page);
		await expect(page.getByRole('status')).toHaveText('Workout deleted.');
		await still(page);
		const frames = await record(page, () => tab(page, 'Settings').tap(), 600);
		expectLeaves(frames, 'Workout deleted.');
		const last = only(frames, 'Workout deleted.').at(-1);
		expect(frames.find(({ path }) => path === '/settings')?.at).toBeLessThan(last?.at ?? 0);
		expect(Math.max(...frames.map(({ screens }) => screens))).toBe(1);
		// The copy that fades out is not for a screen reader, and doesn't stay.
		expect(await page.locator('body').getByText('Workout deleted.').count()).toBe(0);
	});

	test('a message that was already going fades out too when its screen is left', async ({
		page,
	}) => {
		const [, past] = SCREENS;
		if (!past) throw new Error('No screen');
		await seed(page);
		await page.goto(past.path);
		await remove(page, past);
		await expect(undo(page)).toBeVisible();
		await still(page);
		// Deleting the workout closes the message just before the screen goes.
		const frames = await record(page, () => deletePast(page), 900);
		expectLeaves(frames, 'Set removed.');
	});

	test('a message that is still arriving leaves from where it is', async ({ page }) => {
		await seed(page);
		await page.goto('/history/past');
		await page.evaluate(() => {
			const look = () => {
				const message = document.querySelector('.toast > .glass');
				const opacity = Number(message && getComputedStyle(message).opacity);
				const there = location.pathname === '/history' && opacity > 0.05 && opacity < 0.7;
				if (there) document.querySelector<HTMLElement>('nav a[href="/settings"]')?.click();
				else requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
		const frames = await record(page, () => deletePast(page), 900);
		const left = only(
			frames.filter(({ path }) => path === '/settings'),
			'Workout deleted.',
		);
		expect(partly(left).length).toBeGreaterThan(0);
		const opacities = left.map(({ opacity }) => opacity);
		expect(Math.max(...opacities)).toBeLessThan(0.98);
		expect(only(frames.slice(-1), 'Workout deleted.')).toEqual([]);
	});

	test('"Rest over" fades where it is when both messages go with their screen', async ({
		page,
	}) => {
		await seed(page);
		await page.goto('/history/past');
		await deletePast(page);
		await endRestIn(page, 200);
		await expect(page.getByRole('complementary', { name: 'Rest over' })).toBeVisible();
		await still(page);
		const frames = await record(page, () => tab(page, 'Settings').tap(), 600);
		expectLeaves(frames, 'Rest over');
	});

	test('"Rest over" comes and goes smoothly', async ({ page }) => {
		await seed(page);
		await page.goto('/history');
		await expect(tab(page, 'Settings')).toBeVisible();
		const arriving = await record(page, () => endRestIn(page, 300), 1000);
		expectArrives(only(arriving, 'Rest over'));
		const leaving = await record(page, () => tab(page, 'Settings').tap(), 600);
		expectLeaves(leaving, 'Rest over');
	});

	test('"Rest over" glides down when the message under it goes', async ({ page }) => {
		await shortMessages(page);
		await seed(page);
		await page.goto('/history/past');
		await deletePast(page);
		await endRestIn(page, 200);
		const over = page.getByRole('complementary', { name: 'Rest over' });
		await expect(over).toBeVisible();
		await still(page);
		const seen = only(await record(page, async () => {}, STAY_MS + 400), 'Rest over');
		const [from, to] = [seen[0]?.top ?? 0, seen.at(-1)?.top ?? 0];
		expect(to - from).toBeCloseTo(64, 0);
		expect(seen.filter(({ top }) => top > from + 2 && top < to - 2).length).toBeGreaterThan(2);
		expect(seen.every(({ opacity }) => opacity === 1)).toBe(true);
	});

	/** One bar in every frame, the same glass, with what is on it fading in. */
	function expectSwap(frames: Frame[], to: string, moves = true) {
		for (const { bars } of frames) expect(bars.length, 'always one bar').toBe(1);
		const seen = frames.flatMap(({ at, bars }) => bars.map((bar) => ({ at, ...bar })));
		const before = seen[0];
		const after = seen.filter(({ name }) => name === to);
		expect(before?.name).not.toBe(to);
		expect(after.filter(({ contents }) => contents < 0.95).length).toBeGreaterThan(0);
		expect(after.at(-1)?.contents).toBe(1);
		const heights = after.map(({ top }) => top);
		if (moves) {
			const [from, end] = [before?.top ?? 0, heights.at(-1) ?? 0];
			expect(Math.abs(end - from)).toBeCloseTo(8, 0);
			const between = heights.filter(
				(top) => Math.abs(top - from) > 0.5 && Math.abs(top - end) > 0.5,
			);
			expect(between.length, 'the height changes smoothly').toBeGreaterThan(0);
			for (const top of heights) {
				expect(top).toBeGreaterThanOrEqual(Math.min(from, end) - 0.5);
				expect(top).toBeLessThanOrEqual(Math.max(from, end) + 0.5);
			}
		} else expect(new Set(heights).size).toBe(1);
		for (const { at, contents, top, bottom } of after) {
			expect(bottom).toBeCloseTo(before?.bottom ?? 0, 1);
			if (at > (after[0]?.at ?? 0) + MOST_MS) {
				expect([contents, top]).toEqual([1, heights.at(-1)]);
			}
		}
	}

	test('starting a workout turns the tab bar into the Dock', async ({ page }) => {
		await seed(page, { open: false });
		await page.goto('/');
		const start = page.getByRole('button', { name: 'Start empty workout' });
		await expect(start).toBeVisible();
		expectSwap(await record(page, () => start.tap(), 700), 'section');
	});

	test('the Dock and the tab bar turn into each other between screens', async ({ page }) => {
		await seed(page);
		// The first time, the workout is still to be read.
		await expect(tab(page, 'Workout')).toBeVisible();
		expectSwap(await record(page, () => tab(page, 'Workout').tap(), 900), 'section');
		await page.getByRole('button', { name: 'Go to another screen' }).tap();
		await still(page);
		const history = page.getByRole('dialog').getByRole('link', { name: 'History' });
		expectSwap(await record(page, () => history.tap(), 900), 'nav');
	});

	test('the tab bar stays while there is no workout to show', async ({ page }) => {
		await seed(page, { open: false });
		await expect(tab(page, 'Workout')).toBeVisible();
		const frames = await record(page, () => tab(page, 'Workout').tap(), 600);
		for (const { bars } of frames) {
			expect(bars.map(({ name, contents }) => [name, contents])).toEqual([['nav', 1]]);
		}
	});

	for (const open of [true, false]) {
		test(`on opening ${open ? 'the Dock' : 'the tab bar'} shows at once`, async ({ page }) => {
			await seed(page, { open });
			// The first time ever, reading may take so long that the tab bar comes to help.
			await page.goto('/');
			await expect(page.locator('nav.glass, section.glass')).toBeVisible();
			await page.addInitScript(() => {
				window.seen = [];
				const look = () => {
					const bars = [...document.querySelectorAll('nav.glass, section.glass')].map((bar) => ({
						...{ name: bar.localName, top: 0, bottom: 0 },
						contents: Number(getComputedStyle(bar.firstElementChild ?? bar).opacity),
					}));
					window.seen.push({ bars } as Frame);
					requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			});
			await page.reload();
			const bar = open ? 'section' : 'nav';
			await expect(page.locator(`${bar}.glass`)).toBeVisible();
			await page.waitForTimeout(MOST_MS);
			const bars = (await page.evaluate(() => window.seen)).flatMap(({ bars }) => bars);
			expect(bars.length).toBeGreaterThan(0);
			for (const { name, contents } of bars) expect([name, contents]).toEqual([bar, 1]);
		});
	}

	test('Undo rises as always when Workout is opened again', async ({ page }) => {
		const [place] = SCREENS;
		if (!place) throw new Error('No screen');
		await seed(page);
		await page.goto('/');
		await remove(page, place);
		await expect(undo(page)).toBeVisible();
		await page.getByRole('button', { name: 'Go to another screen' }).tap();
		await page.getByRole('dialog').getByRole('link', { name: 'Settings' }).tap();
		await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
		await page.waitForTimeout(MOST_MS);
		expectArrives(only(await record(page, () => tab(page, 'Workout').tap(), 700), 'Undo'));
	});

	test('bars that are swapped quickly never jump', async ({ page }) => {
		// Five times slower, so the swap back always falls in the middle of the first one.
		await page.addInitScript(() => {
			const { animate } = Element.prototype;
			Element.prototype.animate = function (keyframes, options) {
				const { duration } = options as KeyframeAnimationOptions;
				return animate.call(this, keyframes, {
					...(options as KeyframeAnimationOptions),
					duration: Number(duration) * 5,
				});
			};
		});
		await seed(page);
		await page.goto('/history');
		await expect(tab(page, 'Workout')).toBeVisible();
		await page.evaluate(() => {
			const look = () => {
				const height = document.querySelector('section.glass')?.getBoundingClientRect().height ?? 0;
				if (height > 65) history.back();
				else requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
		const frames = await record(page, () => tab(page, 'Workout').tap(), 1500);
		const heights = frames.flatMap(({ bars }) => bars.map(({ top, bottom }) => bottom - top));
		expect(new Set(frames.flatMap(({ bars }) => bars.map(({ name }) => name))).size).toBe(2);
		expect(heights.at(-1)).toBeCloseTo(64, 0);
		const steps = heights.slice(1).map((height, index) => Math.abs(height - (heights[index] ?? 0)));
		expect(Math.max(...steps)).toBeLessThan(2.5);
	});

	/** The only bar there is, through the frames in which it can be seen. */
	const barIn = (frames: Frame[], name: string) =>
		frames.flatMap(({ at, bars }) =>
			bars
				.filter((bar) => bar.name === name)
				.map(({ contents, top }) => ({ at, text: name, opacity: contents, top })),
		);

	/** A bar that nothing follows fades out near its place, and is soon gone. */
	function expectBarLeaves(frames: Frame[], name: string) {
		const seen = barIn(frames, name);
		const full = seen.filter(({ opacity }) => opacity >= 0.98).at(-1);
		const after = seen.filter(({ at }) => at > (full?.at ?? 0));
		expect(partly(after).length, 'it fades out').toBeGreaterThan(0);
		expect((after.at(-1)?.at ?? 0) - (full?.at ?? 0)).toBeLessThan(MOST_MS);
		for (const { top } of after) {
			expect(Math.abs(top - (full?.top ?? 0))).toBeLessThanOrEqual(MOST_MOVE_PX);
		}
		expect(frames.at(-1)?.bars, 'it is gone').toEqual([]);
	}

	test('the bar of a new routine comes and goes smoothly', async ({ page }) => {
		await seed(page, { open: false });
		await page.goto('/');
		const link = (name: string) => main(page).getByRole('link', { name, exact: true });
		await expect(link('New routine')).toBeVisible();
		expectBarLeaves(await record(page, () => link('New routine').tap(), 700), 'nav');

		await page.getByRole('textbox', { name: 'Name' }).fill('Legs B');
		const next = page.getByRole('button', { name: 'Continue', exact: true });
		expectArrives(barIn(await record(page, () => next.tap(), 900), 'div'));

		expectBarLeaves(await record(page, () => link('Add exercise').tap(), 700), 'div');
		expectArrives(barIn(await record(page, () => link('Legs B').tap(), 900), 'div'));

		await page.getByRole('button', { name: 'Discard', exact: true }).tap();
		await still(page);
		const sure = page.getByRole('dialog').getByRole('button', { name: 'Yes, discard it' });
		const back = await record(page, () => sure.tap(), 900);
		for (const { bars } of back) expect(bars.length, 'always one bar').toBe(1);
		const tabs = barIn(back, 'nav');
		expect(partly(tabs).length).toBeGreaterThan(0);
		expect(tabs.at(-1)?.opacity).toBe(1);
		expect(new Set(tabs.map(({ top }) => top)).size).toBe(1);
	});

	test('the bar of a new routine answers a tap while it arrives', async ({ page }) => {
		await seed(page, { open: false });
		await page.goto('/');
		// From a screen with a bar: on opening the app, bars don't arrive.
		await main(page).getByRole('link', { name: 'New routine', exact: true }).tap();
		await page.getByRole('textbox', { name: 'Name' }).fill('Legs B');
		await page.evaluate(() => {
			const look = () => {
				const button = document.querySelector('.draft-bar button');
				if (!button) return requestAnimationFrame(look);
				const { left, top, width, height } = button.getBoundingClientRect();
				document
					.elementFromPoint(left + width / 2, top + height / 2)
					?.closest('button')
					?.click();
			};
			requestAnimationFrame(look);
		});
		await page.getByRole('button', { name: 'Continue', exact: true }).tap();
		await expect(page.getByRole('dialog', { name: 'Discard this routine?' })).toBeVisible();
	});
});

test('with reduced motion messages and bars only fade', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const [place] = SCREENS;
	if (!place) throw new Error('No screen');
	await show(page, place);
	expectArrives(only(await record(page, () => remove(page, place), 700), 'Undo'), false);
	expectLeaves(await record(page, async () => {}, STAY_MS + 300), 'Undo', false);
	await page.getByRole('button', { name: 'Go to another screen' }).tap();
	await still(page);
	const history = page.getByRole('dialog').getByRole('link', { name: 'History' });
	const frames = await record(page, () => history.tap(), 700);
	const bars = frames.flatMap(({ bars }) => bars).filter(({ name }) => name === 'nav');
	expect(bars.some(({ contents }) => contents < 0.95)).toBe(true);
	expect(new Set(bars.map(({ top }) => top)).size).toBe(1);
});
