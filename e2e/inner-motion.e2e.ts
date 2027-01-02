import { expect, type Page, test } from '@playwright/test';
import { framesOf } from './support/frames';
import { still } from './support/motion';
import { seed } from './support/places';

const MOST_MS = 300;

const between = (values: string[]) => {
	const ends = [values[0], values.at(-1)];
	return values.filter((value) => !ends.includes(value));
};
const partly = (opacities: number[]) =>
	opacities.filter((opacity) => opacity > 0.02 && opacity < 0.98);

/** What the first two sets of the open workout look like. */
const lookAtSets = () => {
	const [first, second] = [...document.querySelectorAll('main fieldset')].map((row) => {
		const number = row.querySelector('button');
		return {
			band: getComputedStyle(row, '::before').opacity,
			number: number ? getComputedStyle(number).backgroundColor : '',
			top: row.getBoundingClientRect().top + scrollY,
			done: row.querySelector('[aria-pressed]')?.getAttribute('aria-pressed') === 'true',
		};
	});
	return { first, second };
};

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
	test(`a set turns green smoothly, and back (${reducedMotion})`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion });
		await seed(page);
		await page.goto('/workout');
		const done = page.getByRole('main').getByRole('button', { name: 'Done', exact: true }).first();
		await expect(done).toBeVisible();
		await still(page);
		for (const marking of [true, false]) {
			const frames = await framesOf(page, lookAtSets, () => done.tap(), 700);
			const plain = frames[0]?.first?.band;
			const change = frames.findIndex(({ first }) => first?.done === marking);
			expect(change).toBeGreaterThan(0);
			for (const { first } of frames.slice(0, change)) {
				expect(first?.band, 'not before it is saved').toBe(plain);
			}
			expect(frames.at(-1)?.first?.band).not.toBe(plain);
			expect(between(frames.map(({ first }) => first?.band ?? '')).length).toBeGreaterThan(0);
			const numbers = frames.map(({ second }) => second?.number ?? '');
			expect(between(numbers).length, 'the number of the next set').toBeGreaterThan(0);
			const start = frames[change]?.at ?? 0;
			const last = frames.at(-1);
			for (const { at, first, second } of frames) {
				expect([first?.top, second?.top]).toEqual([last?.first?.top, last?.second?.top]);
				if (at > start + MOST_MS) expect([first, second]).toEqual([last?.first, last?.second]);
			}
		}
	});
}

for (const media of [
	{ colorScheme: 'light' },
	{ colorScheme: 'dark' },
	{ forcedColors: 'active' },
] as const) {
	const [look] = Object.values(media);
	test(`the current set has a number of its own colour, and no box (${look})`, async ({ page }) => {
		await page.emulateMedia(media);
		await seed(page);
		await page.goto('/workout');
		await expect(page.locator('main fieldset').first()).toBeVisible();
		await still(page);
		const rows = await page.locator('main fieldset').evaluateAll((all) =>
			all.map((row) => {
				const number = row.querySelector('button');
				const { outlineStyle, borderStyle, borderWidth, boxShadow } = getComputedStyle(row);
				return {
					current: row.getAttribute('aria-current') === 'step',
					color: number ? getComputedStyle(number).backgroundColor : '',
					boxed:
						outlineStyle !== 'none' ||
						(borderStyle !== 'none' && borderWidth !== '0px') ||
						boxShadow !== 'none',
				};
			}),
		);
		expect(rows.filter(({ boxed }) => boxed)).toEqual([]);
		const current = rows.filter((row) => row.current);
		expect(current).toHaveLength(1);
		expect(rows.filter(({ color }) => color === current[0]?.color)).toHaveLength(1);
	});
}

/** The green band behind each done set of the first exercise, and its distance to what the row holds. */
const bandsOfDoneSets = () => {
	const probe = document.body.appendChild(document.createElement('i'));
	probe.style.backgroundColor = 'var(--color-accent-soft)';
	const green = getComputedStyle(probe).backgroundColor;
	probe.remove();
	return [...document.querySelectorAll('main section:first-of-type fieldset')]
		.filter((row) => row.querySelector('[aria-pressed="true"]'))
		.map((row) => {
			const box = row.getBoundingClientRect();
			const band = getComputedStyle(row, '::before');
			const held = [...row.querySelectorAll(':scope > :not(legend)')].map((part) =>
				part.getBoundingClientRect(),
			);
			const px = Number.parseFloat;
			const top = box.top + px(band.top);
			const bottom = box.bottom - px(band.bottom);
			return {
				look: { opacity: band.opacity, green: band.backgroundColor === green },
				...{ top, bottom },
				above: Math.min(...held.map((part) => part.top)) - top,
				below: bottom - Math.max(...held.map((part) => part.bottom)),
				left: Math.min(...held.map((part) => part.left)) - (box.left + px(band.left)),
				right: box.right - px(band.right) - Math.max(...held.map((part) => part.right)),
				corners: [band.borderTopLeftRadius, band.borderBottomLeftRadius].map(px),
			};
		});
};

test('done sets share one green band, larger than their controls', async ({ page }) => {
	await seed(page);
	await page.goto('/workout');
	const exercise = page.locator('main section').first();
	const done = exercise.getByRole('button', { name: 'Done', exact: true });
	await expect(done.first()).toBeVisible();
	for (const index of [0, 1]) {
		await done.nth(index).tap();
		await expect(done.nth(index)).toHaveAttribute('aria-pressed', 'true');
	}
	await still(page);
	const [first, second, ...others] = await page.evaluate(bandsOfDoneSets);
	expect(others).toEqual([]);
	const look = { opacity: '1', green: true };
	expect(first).toMatchObject({ look, left: 6, right: 6, above: 6, corners: [18, 0] });
	expect(second).toMatchObject({ look, left: 6, right: 6, below: 6, corners: [0, 18] });
	expect(first?.bottom).toBe(second?.top);
});

/** The lower end of the first set's band, where the second one joins it. */
const lookAtJoin = () => {
	const row = document.querySelector('main fieldset');
	if (!row) return { bottom: '', corner: '' };
	const { bottom, borderBottomLeftRadius } = getComputedStyle(row, '::before');
	return { bottom, corner: borderBottomLeftRadius };
};

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
	test(`the bands of two sets join and part smoothly (${reducedMotion})`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion });
		await seed(page);
		await page.goto('/workout');
		const done = page.getByRole('main').getByRole('button', { name: 'Done', exact: true });
		await done.first().tap();
		await expect(done.first()).toHaveAttribute('aria-pressed', 'true');
		await still(page);
		for (const joined of [true, false]) {
			const frames = await framesOf(page, lookAtJoin, () => done.nth(1).tap(), 700);
			const end = joined ? { bottom: '-4px', corner: '0px' } : { bottom: '0px', corner: '18px' };
			expect(frames.at(-1)).toMatchObject(end);
			expect(between(frames.map(({ bottom }) => bottom)).length).toBeGreaterThan(0);
			expect(between(frames.map(({ corner }) => corner)).length).toBeGreaterThan(0);
		}
	});
}

/** Before the page opens. The reads are slow only once `data-slow` says so. */
async function prepareSlowReads(page: Page) {
	await page.addInitScript(() => {
		const { addEventListener } = IDBRequest.prototype;
		IDBRequest.prototype.addEventListener = function (type: string, listener: unknown) {
			const call = listener as (event: Event) => void;
			const later = (event: Event) => {
				const ms = Number(document.documentElement.dataset.slow ?? 0);
				// A read that others follow in the same transaction can't wait: it would end.
				const { result } = event.target as IDBRequest;
				if (ms && (Array.isArray(result) || !location.pathname.startsWith('/workout/')))
					setTimeout(() => call(event), ms);
				else call(event);
			};
			addEventListener.call(this, type, type === 'success' ? later : call);
		};
	});
}

/** The grey shapes, also while they leave, and the element the test calls the content. */
const lookAtLoading = () => {
	const opacityOf = (element: Element | null) => {
		if (!element) return 0;
		let opacity = 1;
		for (let el: Element | null = element; el; el = el.parentElement) {
			opacity *= Number(getComputedStyle(el).opacity);
		}
		return opacity;
	};
	const all = [...document.querySelectorAll('[data-skeleton], [data-leaving]:not(.glass)')];
	const shapes = document.querySelector('[data-skeleton], [data-leaving]:not(.glass)');
	const content = document.querySelector(document.documentElement.dataset.content || 'none');
	const action = document.querySelector('main header .btn');
	return {
		path: location.pathname,
		leaving: !!shapes?.matches('[data-leaving]'),
		copies: document.querySelectorAll('[data-leaving]:not(.glass)').length,
		// What holds the shapes, and the shapes themselves, which breathe.
		shapes: opacityOf(shapes),
		strength: Math.max(0, ...all.map((one) => opacityOf(one.lastElementChild))),
		header: opacityOf(document.querySelector('main header')),
		shapesTop: shapes?.getBoundingClientRect().top ?? null,
		leavingTop: document.querySelector('[data-leaving]:not(.glass)')?.getBoundingClientRect().top,
		there: !!content,
		content: opacityOf(content),
		contentTop: content?.getBoundingClientRect().top ?? null,
		action: action ? opacityOf(action) : null,
	};
};

const LOADING = [
	{
		name: 'the history',
		from: '/workout',
		to: '/history',
		content: 'main a[href="/history/past"]',
	},
	{ name: 'a past workout', from: '/history', to: '/history/past', content: 'main section h2' },
	{ name: 'a routine', from: '/workout', to: '/routines/routine', content: 'main section h2' },
	{ name: 'the exercises', from: '/workout', to: '/exercises', content: 'main li' },
];

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
	for (const { name, from, to, content } of LOADING) {
		test(`grey shapes turn into ${name} smoothly (${reducedMotion})`, async ({ page }) => {
			await page.emulateMedia({ reducedMotion });
			await prepareSlowReads(page);
			await seed(page, { open: false });
			await page.goto(from);
			const link = page.locator(`a[href="${to}"]`).first();
			await expect(link).toBeVisible();
			await page.evaluate((content) => {
				document.documentElement.dataset.content = content;
				document.documentElement.dataset.slow = '400';
			}, content);
			const all = await framesOf(
				page,
				lookAtLoading,
				async () => {
					await link.tap();
					await expect(page.locator(content).first()).toBeVisible();
				},
				700,
			);
			const frames = all.filter(({ path }) => path === to);
			const shown = frames.filter(({ shapes, leaving }) => shapes > 0 && !leaving);
			expect(partly(shown.map(({ shapes }) => shapes)).length, 'shapes fade in').toBeGreaterThan(0);
			expect(shown.at(-1)?.shapes).toBe(1);

			const swap = frames.findIndex(({ there }) => there);
			const after = frames.slice(swap);
			const start = after[0]?.at ?? 0;
			expect(partly(after.map(({ content }) => content)).length).toBeGreaterThan(0);
			for (const frame of after) {
				// Never blank: the one covers for the other.
				expect(frame.content + frame.shapes).toBeGreaterThan(0.8);
				expect(frame.copies).toBeLessThanOrEqual(1);
				expect(frame.contentTop).toBeCloseTo(after.at(-1)?.contentTop ?? 0, 0);
				if (frame.leaving) {
					expect(frame.shapesTop).toBeCloseTo(shown.at(-1)?.shapesTop ?? 0, 0);
				}
				if (frame.at > start + MOST_MS) expect([frame.content, frame.copies]).toEqual([1, 0]);
			}
			// A button of the header that comes with the content comes like it.
			if (frames[swap - 1]?.action === null && after.at(-1)?.action === 1) {
				expect(partly(after.map(({ action }) => action ?? 0)).length).toBeGreaterThan(0);
			}
		});
	}
}

/** Goes to `to` with reads that take `ms`, as a tap on a link would. */
async function openSlowly(page: Page, to: string, content: string, ms: number) {
	await expect(page.locator('nav, section.glass')).toBeVisible();
	await page.evaluate(
		({ to, content, ms }) => {
			document.documentElement.dataset.content = content;
			document.documentElement.dataset.slow = String(ms);
			const link = Object.assign(document.createElement('a'), { href: to });
			document.body.append(link);
			link.click();
		},
		{ to, content, ms },
	);
}

test('grey shapes leave as faint as they were', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await prepareSlowReads(page);
	await seed(page, { open: false });
	const content = 'main a[href="/history/past"]';
	const frames = await framesOf(
		page,
		lookAtLoading,
		() => openSlowly(page, '/history', content, 1100),
		2000,
	);
	const first = frames.findIndex(({ leaving }) => leaving);
	expect(frames[first - 1]?.strength, 'they had breathed out').toBeLessThan(0.85);
	for (let at = first; frames[at]?.leaving; at++) {
		expect(frames[at]?.strength).toBeLessThanOrEqual((frames[at - 1]?.strength ?? 0) + 0.03);
	}
});

// Here the whole screen is swapped for another, or a second thing loads after the first.
for (const { to, content, open, ms } of [
	{ to: '/routines/routine/add', content: 'main li', open: false, ms: 400 },
	{ to: '/workout/add', content: 'main li', open: true, ms: 400 },
	{ to: '/workout', content: '[data-start]', open: false, ms: 400 },
	{ to: '/exercises/new?routine=draft', content: 'main input', open: false, ms: 400 },
]) {
	test(`${to} is never blank while it loads in steps`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await prepareSlowReads(page);
		await seed(page, { open });
		if (to.includes('draft')) {
			await page.goto('/routines/new');
			await page.getByRole('textbox', { name: 'Name' }).fill('Legs B');
			await page.getByRole('button', { name: 'Continue', exact: true }).tap();
			await expect(page.getByRole('heading', { level: 1, name: 'Legs B' })).toBeVisible();
			await page.goto('/settings');
		}
		const all = await framesOf(
			page,
			lookAtLoading,
			async () => {
				await openSlowly(page, to, content, ms);
				await expect(page.locator(content).first()).toBeVisible();
			},
			700,
		);
		const frames = all.filter(({ path }) => path === to.split('?')[0]);
		const seen = frames.slice(frames.findIndex(({ strength }) => strength > 0.45));
		expect(seen.length).toBeGreaterThan(10);
		for (const { strength, content, header, copies } of seen) {
			expect(strength + content, 'never blank').toBeGreaterThan(0.35);
			expect(copies).toBeLessThanOrEqual(1);
			if (content) expect(header, 'the title stays').toBe(1);
		}
		for (const [index, { leavingTop }] of seen.entries()) {
			const before = seen[index - 1];
			if (leavingTop === undefined || !before) continue;
			const place = before.leavingTop ?? before.shapesTop ?? 0;
			expect.soft(leavingTop, 'shapes leave where they were').toBeCloseTo(place, 0);
		}
		// A button of the header that comes later comes smoothly, also with a new screen.
		const comes = seen.findIndex(({ action }) => action !== null);
		if (comes > 0) {
			const actions = seen.slice(comes).map(({ action }) => action ?? 0);
			expect.soft(partly(actions).length, 'the header button fades in').toBeGreaterThan(0);
			expect(actions.at(-1)).toBe(1);
		}
		expect(partly(seen.map(({ content }) => content)).length).toBeGreaterThan(0);
		expect(seen.at(-1)).toMatchObject({ strength: 0, content: 1, copies: 0 });
	});
}

/** Leaves as a tap on a link would. Settings has no grey shapes of its own, and every tab does. */
const toSettings = (page: Page) =>
	page.evaluate(() => {
		const link = Object.assign(document.createElement('a'), { href: '/settings' });
		document.body.append(link);
		link.click();
	});

for (const loaded of [true, false]) {
	test(`grey shapes are forgotten once gone, ${loaded ? 'replaced' : 'left'}`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await page.addInitScript(() => {
			const shapes: WeakRef<Element>[] = [];
			const known = new WeakSet<Element>();
			Object.assign(window, { shapes });
			new MutationObserver(() => {
				const shown = document.querySelector('[data-skeleton]');
				if (!shown || known.has(shown)) return;
				known.add(shown);
				shapes.push(new WeakRef(shown));
			}).observe(document, { childList: true, subtree: true });
		});
		await prepareSlowReads(page);
		await seed(page, { open: false });
		const content = 'main a[href="/history/past"]';
		for (let visit = 0; visit < 4; visit++) {
			// Not through Workout, which has grey shapes of its own.
			await openSlowly(page, '/history', content, loaded ? 250 : 5000);
			await expect(page.locator('main [data-skeleton]')).toBeVisible();
			if (loaded) await expect(page.locator(content)).toBeVisible();
			await toSettings(page);
			await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
		}
		await page.waitForTimeout(MOST_MS);
		const devtools = await page.context().newCDPSession(page);
		// An endless animation keeps its element in memory, and the phone busy.
		const alive = async () => {
			await devtools.send('HeapProfiler.collectGarbage');
			return page.evaluate(() => {
				const { shapes } = window as unknown as { shapes: WeakRef<Element>[] };
				return [shapes.length, shapes.filter((one) => one.deref()).length];
			});
		};
		// The last one may still be held by the page itself.
		await expect.poll(async () => (await alive())[1], { timeout: 6000 }).toBeLessThanOrEqual(1);
		expect((await alive())[0]).toBe(4);
	});
}

test('grey shapes go with their screen when it is left', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await prepareSlowReads(page);
	await seed(page, { open: false });
	await openSlowly(page, '/history', 'main h1', 3000);
	await expect(page.locator('[data-skeleton]')).toBeVisible();
	const frames = await framesOf(page, lookAtLoading, () => toSettings(page));
	const after = frames.filter(({ path }) => path === '/settings');
	expect(after.length).toBeGreaterThan(5);
	// From the second frame: the address can change just before the screen does.
	for (const { strength } of after.slice(2)) expect(strength).toBe(0);
});

test('grey shapes that are still coming in leave from where they are', async ({ page }) => {
	// Five times slower, so the content always comes while the shapes fade in.
	await page.addInitScript(() => {
		const { animate } = Element.prototype;
		Element.prototype.animate = function (keyframes, options) {
			const usual = options as KeyframeAnimationOptions;
			return animate.call(this, keyframes, { ...usual, duration: Number(usual.duration) * 5 });
		};
	});
	await prepareSlowReads(page);
	await seed(page, { open: false });
	await page.goto('/workout');
	const link = page.locator('a[href="/history"]').first();
	await expect(link).toBeVisible();
	await page.evaluate(() => {
		document.documentElement.dataset.content = 'main a[href="/history/past"]';
		document.documentElement.dataset.slow = '220';
	});
	const frames = await framesOf(page, lookAtLoading, () => link.tap(), 1500);
	const first = frames.findIndex(({ leaving }) => leaving);
	const before = frames[first - 1]?.shapes ?? 1;
	expect(before, 'they were still coming in').toBeLessThan(0.9);
	expect(frames[first]?.shapes).toBeLessThan(before + 0.12);
});

const QUESTIONS = [
	{ path: '/workout', opener: 'Finish', ask: 'Discard workout', confirm: 'Yes, discard it' },
	{
		path: '/history/past',
		opener: 'Workout options',
		ask: 'Delete workout',
		confirm: 'Yes, delete it',
	},
	{
		path: '/routines/routine',
		opener: 'Routine options',
		ask: 'Delete routine',
		confirm: 'Yes, delete it',
	},
];

/** The open sheet, and what is under the finger that pressed the button before. */
const lookAtSheet = () => {
	const sheet = document.querySelector('dialog[open]');
	const buttons = [...(sheet?.querySelectorAll('button') ?? [])];
	const confirm = buttons.find((one) => one.textContent.trim().startsWith('Yes,'));
	const [x = 0, y = 0] = (document.documentElement.dataset.finger ?? '').split(' ').map(Number);
	const box = confirm?.getBoundingClientRect();
	const hits = (x: number, y: number) =>
		document.elementFromPoint(x, y)?.closest('button')?.textContent.trim() ?? '';
	let opacity = 1;
	for (let el: Element | null | undefined = confirm; el; el = el.parentElement) {
		opacity *= Number(getComputedStyle(el).opacity);
	}
	return {
		asks: !!confirm,
		...{ opacity, top: sheet?.getBoundingClientRect().top ?? 0 },
		bottom: sheet?.getBoundingClientRect().bottom ?? 0,
		confirmTop: box?.top ?? 0,
		hit: box ? hits(box.left + box.width / 2, box.top + box.height / 2) : '',
		underFinger: hits(x, y),
	};
};

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
	for (const { path, opener, ask, confirm } of QUESTIONS) {
		test(`"${ask}" turns the sheet into its question smoothly (${reducedMotion})`, async ({
			page,
			// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #62
		}) => {
			await page.emulateMedia({ reducedMotion });
			await seed(page);
			await page.goto(path);
			if (path === '/workout') {
				await page.getByRole('button', { name: 'Done', exact: true }).first().tap();
			}
			await page.getByRole('button', { name: opener, exact: true }).tap();
			const button = page.getByRole('dialog').getByRole('button', { name: ask });
			await expect(button).toBeVisible();
			await still(page);
			const box = await button.boundingBox();
			if (!box) throw new Error('No button');
			await page.evaluate(
				(finger) => {
					document.documentElement.dataset.finger = finger;
				},
				`${box.x + box.width / 2} ${box.y + box.height / 2}`,
			);
			const frames = await framesOf(page, lookAtSheet, () => button.tap(), 600);

			const before = frames.filter(({ asks }) => !asks).at(-1);
			const after = frames.filter(({ asks }) => asks);
			const last = after.at(-1);
			expect(last?.top).toBeGreaterThan((before?.top ?? 0) + 10);
			expect(partly(after.map(({ opacity }) => opacity)).length).toBeGreaterThan(0);
			for (const [index, frame] of after.entries()) {
				expect(frame.hit, 'it answers from the first frame').toBe(confirm);
				expect(frame.underFinger, 'a second tap never confirms').not.toBe(confirm);
				expect(frame.confirmTop, 'it stays in place').toBeCloseTo(last?.confirmTop ?? 0, 0);
				expect(frame.bottom).toBeCloseTo(before?.bottom ?? 0, 0);
				expect(frame.top).toBeGreaterThanOrEqual((after[index - 1]?.top ?? 0) - 0.5);
				if (frame.at > (after[0]?.at ?? 0) + MOST_MS) {
					expect([frame.top, frame.opacity]).toEqual([last?.top, 1]);
				}
			}
			const tops = after.map(({ top }) => Math.round(top));
			const gliding = new Set(tops).size - 1;
			if (reducedMotion === 'reduce') expect(gliding).toBe(0);
			else {
				expect(gliding, 'the edge glides').toBeGreaterThan(1);
				expect((after[0]?.top ?? 0) - (before?.top ?? 0)).toBeLessThan(
					((last?.top ?? 0) - (before?.top ?? 0)) * 0.7,
				);
			}
			await expect(page.getByRole('dialog').getByRole('heading')).toBeFocused();
		});
	}
}
