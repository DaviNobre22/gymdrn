import { expect, type Page, test } from '@playwright/test';
import { seedFiveYears } from './support/database';

const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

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

test('adding an exercise is quick, with 5 years of workouts', async ({ page, context }) => {
	test.setTimeout(60_000);
	await page.goto('/');
	await seedFiveYears(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	const cdp = await context.newCDPSession(page);
	const open: number[] = [];
	const again: number[] = [];
	const pick: number[] = [];
	for (let run = 0; run < 3; run++) {
		await page.reload();
		if (run === 0)
			await page
				.getByRole('button', { name: /^Start/ })
				.first()
				.tap();
		await expect(add(page)).toBeVisible();
		await page.waitForTimeout(1000);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });
		open.push(await tapUntil(page, add(page), 'main li'));
		await page.waitForTimeout(500);
		pick.push(
			await tapUntil(
				page,
				rows(page)
					.nth(run * 2)
					.getByRole('button'),
				'main section input',
			),
		);
		await page.waitForTimeout(500);
		again.push(await tapUntil(page, add(page), 'main li'));
		await page.waitForTimeout(500);
		pick.push(
			await tapUntil(
				page,
				rows(page)
					.nth(run * 2 + 1)
					.getByRole('button'),
				'main section input',
			),
		);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
	}
	const show = (times: number[]) => times.map((ms) => ms.toFixed(0)).join(', ');
	console.log(`first open: ${show(open)} | open again: ${show(again)} | pick: ${show(pick)} ms`);
});
