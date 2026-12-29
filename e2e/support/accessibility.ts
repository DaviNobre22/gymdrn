import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/** Waits until the screen has come in: before that it is still moving and fading. */
export async function cameIn(page: Page) {
	await page.evaluate(() =>
		Promise.allSettled(
			[...document.querySelectorAll('main > *')].flatMap((part) =>
				part.getAnimations().map(({ finished }) => finished),
			),
		),
	);
}

/** Scans the screen as it stays: text that is still fading in has too little contrast. */
export async function scan(page: Page) {
	await cameIn(page);
	return new AxeBuilder({ page }).analyze();
}
