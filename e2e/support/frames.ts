import type { Page } from '@playwright/test';

/**
 * What `look` sees in every frame from now on, while `act` runs and for `ms` after it.
 * `look` runs in the page, so it can use nothing from outside itself.
 */
export async function framesOf<T>(
	page: Page,
	look: () => T,
	act: () => Promise<unknown>,
	ms = 600,
): Promise<(T & { at: number })[]> {
	await page.evaluate(`(() => {
		const look = ${look};
		const frames = [];
		window.frames_ = frames;
		const next = () => {
			if (window.frames_ !== frames) return;
			frames.push({ at: performance.now(), ...look() });
			requestAnimationFrame(next);
		};
		requestAnimationFrame(next);
	})()`);
	await act();
	await page.waitForTimeout(ms);
	return page.evaluate(`(() => {
		const frames = window.frames_;
		window.frames_ = null;
		return frames;
	})()`);
}
