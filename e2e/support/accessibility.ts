import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/** Scans the screen as it stays: text that is still fading in has too little contrast. */
export async function scan(page: Page) {
	await page.evaluate(() =>
		Promise.allSettled(
			[...document.querySelectorAll('main > *')].flatMap((part) =>
				part.getAnimations().map(({ finished }) => finished),
			),
		),
	);
	return new AxeBuilder({ page }).analyze();
}
