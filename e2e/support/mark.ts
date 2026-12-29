import type { Locator, Page } from '@playwright/test';

declare global {
	interface Window {
		shown: Promise<number>;
	}
}

/** Taps the check of a set. Returns the ms from the tap until the frame that shows it done. */
export async function timeToMark(page: Page, box: Locator): Promise<number> {
	await box.scrollIntoViewIfNeeded();
	await box.evaluate((element) => {
		window.shown = new Promise((resolve) => {
			element.addEventListener(
				'click',
				(event) => {
					const observer = new MutationObserver(() => {
						if (element.getAttribute('aria-pressed') !== 'true') return;
						observer.disconnect();
						requestAnimationFrame(() => {
							// Runs right after this frame's layout and paint.
							const { port1, port2 } = new MessageChannel();
							port1.onmessage = () => resolve(performance.now() - event.timeStamp);
							port2.postMessage(null);
						});
					});
					observer.observe(element, { attributes: true, attributeFilter: ['aria-pressed'] });
				},
				{ capture: true, once: true },
			);
		});
	});
	await box.tap();
	return page.evaluate(() => window.shown);
}
