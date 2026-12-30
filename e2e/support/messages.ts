import type { Page } from '@playwright/test';

/** Messages stay 8 seconds. With `shortMessages` they stay this long, so the tests don't wait. */
export const STAY_MS = 1200;
const USUAL_MS = 8000;

/** What is seen of every message that is on screen now: `.message` is only where it goes. */
export const messages = (page: Page) => page.locator('.message.open > *');

export async function shortMessages(page: Page) {
	await page.addInitScript(
		([usual, stay]) => {
			const { setTimeout } = window;
			window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) =>
				setTimeout(run, ms === usual ? stay : ms, ...rest)) as typeof window.setTimeout;
		},
		[USUAL_MS, STAY_MS],
	);
}

/** A rest of no workout in particular, that ends in `ms`. */
export async function endRestIn(page: Page, ms: number) {
	await page.evaluate((ms) => {
		const rest = { workoutId: 'other', setId: 'other', endsAt: Date.now() + ms, total: 120_000 };
		localStorage.setItem('rest', JSON.stringify(rest));
		document.dispatchEvent(new Event('visibilitychange'));
	}, ms);
}
