import type { Page } from '@playwright/test';

/** Waits until nothing on the screen moves or fades. What repeats for ever doesn't count. */
export async function still(page: Page) {
	await page.evaluate(() =>
		Promise.allSettled(
			document
				.getAnimations()
				.filter(({ effect }) => effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
				.map(({ finished }) => finished),
		),
	);
}
