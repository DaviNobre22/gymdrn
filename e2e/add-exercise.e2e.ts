import { expect, type Page, test } from '@playwright/test';
import { addDatabase, seedFiveYears } from './support/database';

const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

// Until painted, the middle of 7 tries. Both were slower, and slower still with a longer workout.
const OPEN_MS = 250;
const PICK_MS = 350;
const PICKS = [
	'Triceps Pushdown',
	'Face Pull',
	'Barbell Curl',
	'Leg Press',
	'Plank',
	'Hammer Curls',
	'Leg Extensions',
];

const add = (page: Page) => page.getByRole('link', { name: 'Add exercise' });
const rows = (page: Page) => page.getByRole('main').getByRole('listitem');

/** From the tap on `target` until `selector` was painted, in ms. */
async function tapUntil(page: Page, target: ReturnType<Page['locator']>, selector: string) {
	await page.evaluate((wanted) => {
		window.shown = new Promise((resolve) => {
			addEventListener(
				'click',
				(event) => {
					const check = () => {
						if (!document.querySelector(wanted) && performance.now() - event.timeStamp < 5000)
							return void requestAnimationFrame(check);
						const { port1, port2 } = new MessageChannel();
						port1.onmessage = () => resolve(performance.now() - event.timeStamp);
						port2.postMessage(null);
					};
					requestAnimationFrame(check);
				},
				{ capture: true, once: true },
			);
		});
	}, selector);
	await target.tap();
	return page.evaluate(() => window.shown);
}

declare global {
	interface Window {
		shown: Promise<number>;
	}
}

const middle = (times: number[]) => [...times].sort((a, b) => a - b)[times.length >> 1] ?? 0;

test('adding an exercise is quick, with 5 years of workouts', async ({ page, context }) => {
	test.setTimeout(60_000);
	await page.goto('/workout');
	await seedFiveYears(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await page
		.getByRole('button', { name: /^Start/ })
		.first()
		.tap();
	await expect(add(page)).toBeVisible();
	await page.waitForTimeout(1000);
	const cdp = await context.newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
	const open: number[] = [];
	const pick: number[] = [];
	for (let run = 0; run < PICKS.length; run++) {
		open.push(await tapUntil(page, add(page), 'main:not([hidden]) li'));
		await page.waitForTimeout(400);
		const next = rows(page).filter({ hasText: PICKS[run] ?? '' });
		await page.getByRole('searchbox').fill(PICKS[run] ?? '');
		await page.waitForTimeout(200);
		pick.push(
			await tapUntil(page, next.first().getByRole('button'), 'main:not([hidden]) fieldset input'),
		);
		await page.waitForTimeout(400);
	}
	const show = (times: number[]) => times.map((ms) => ms.toFixed(0)).join(', ');
	console.log(
		`open: ${show(open)} (${middle(open).toFixed(0)}) | pick: ${show(pick)} (${middle(pick).toFixed(0)}) ms`,
	);
	expect(middle(open)).toBeLessThan(OPEN_MS);
	expect(middle(pick)).toBeLessThan(PICK_MS);
});

/** Six finished workouts, legs last, and none under way. */
async function addHistory(page: Page) {
	await page.goto('/workout');
	await addDatabase(page);
	await page.evaluate(async () => {
		const push = ['Barbell_Bench_Press_-_Medium_Grip', 'Side_Lateral_Raise', 'Triceps_Pushdown'];
		const legs = ['Barbell_Squat', 'Leg_Extensions', 'Standing_Calf_Raises'];
		const db = await gymdrnDatabase.openDatabase();
		await db.save({
			workouts: [push, legs, push, legs, push, legs].map((exerciseIds, index) => {
				const finishedAt = Date.now() - (10 - index) * 24 * 60 * 60 * 1000;
				return { id: `${index}`, name: '', startedAt: finishedAt - 1, finishedAt, exerciseIds };
			}),
		});
		db.close();
	});
	await page.reload();
}

test('the workout is not built again when an exercise is added', async ({ page }) => {
	await addHistory(page);
	await page
		.getByRole('button', { name: 'Start workout' })
		.or(page.getByRole('button', { name: 'Start empty workout' }))
		.tap();
	for (const [index, name] of ['Barbell Squat', 'Leg Extensions'].entries()) {
		await add(page).tap();
		await expect(page).toHaveTitle('Add exercise · gymdrn');
		await expect(page.getByRole('main')).toHaveCount(1);
		await page.getByRole('listitem').filter({ hasText: name }).first().getByRole('button').tap();
		const block = page.getByRole('region', { name, exact: true });
		await expect(block).toBeInViewport();
		await expect(page).toHaveTitle('Workout · gymdrn');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workout');
		if (index > 0) break;
		await block.evaluate((element) => element.setAttribute('data-kept', ''));
	}
	await expect(page.locator('[data-kept]')).toBeVisible();
});

test('your exercises come first, led by what goes with the workout', async ({ page }) => {
	await addHistory(page);
	await page
		.getByRole('button', { name: /^Start/ })
		.first()
		.tap();
	const yours = page.getByRole('list', { name: 'Your exercises' }).getByRole('listitem');
	await add(page).tap();
	await expect(yours).toHaveCount(6);
	await expect(yours.first()).toContainText('Barbell Squat');
	await yours.filter({ hasText: 'Barbell Bench Press' }).getByRole('button').tap();
	await add(page).tap();
	await expect(yours.nth(0)).toContainText('Side Lateral Raise');
	await expect(yours.nth(1)).toContainText('Triceps Pushdown');
	await expect(yours.last()).toContainText('Barbell Bench Press');
	await expect(yours.last()).toContainText('Added');
	await expect(page.getByRole('list', { name: 'Popular' })).toBeVisible();
});

test('going back to the list with a sheet open leaves nothing over it', async ({ page }) => {
	await addHistory(page);
	await page
		.getByRole('button', { name: /^Start/ })
		.first()
		.tap();
	await add(page).tap();
	await rows(page).first().getByRole('button').tap();
	const sheets = [
		page.getByRole('button', { name: 'Go to another screen' }),
		page.getByRole('main').getByRole('button', { name: 'Finish', exact: true }),
	];
	for (const opener of sheets) {
		await add(page).tap();
		await expect(page.getByRole('searchbox')).toBeVisible();
		await page.getByRole('main').getByRole('link', { name: 'Workout', exact: true }).tap();
		await opener.tap();
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.goBack();
		await expect(page).toHaveURL('/workout/add');
		await expect(page.locator('dialog[open]')).toHaveCount(0);
		await page.getByRole('searchbox').tap();
		await page.keyboard.type('squat');
		await expect(rows(page).first()).toContainText('Squat');
		expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
		await page.getByRole('main').getByRole('link', { name: 'Workout', exact: true }).tap();
	}
});
