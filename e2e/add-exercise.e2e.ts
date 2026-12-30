import { expect, type Page, test } from '@playwright/test';
import { seedFiveYears } from './support/database';

const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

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
	await page.goto('/');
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
		open.push(await tapUntil(page, add(page), 'main li'));
		await page.waitForTimeout(400);
		const next = rows(page).filter({ hasText: PICKS[run] ?? '' });
		await page.getByRole('searchbox').fill(PICKS[run] ?? '');
		await page.waitForTimeout(200);
		pick.push(await tapUntil(page, next.first().getByRole('button'), 'main section input'));
		await page.waitForTimeout(400);
	}
	const show = (times: number[]) => times.map((ms) => ms.toFixed(0)).join(', ');
	console.log(
		`open: ${show(open)} (${middle(open).toFixed(0)}) | pick: ${show(pick)} (${middle(pick).toFixed(0)}) ms`,
	);
});
