import type { Page } from '@playwright/test';

/** What sticks out of the page sideways, or '' when it all fits. */
export const tooWide = (page: Page) =>
	page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		if (scrollWidth <= clientWidth) return '';
		// The innermost element whose text sticks out of it.
		const wide = [...document.querySelectorAll('main *')].findLast(
			(element) => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1,
		);
		return `${scrollWidth - clientWidth} px too wide: ${wide?.outerHTML.slice(0, 120)}`;
	});

/** What the focus is on when something covers it or it is off the screen, or ''. */
export const hiddenFocus = (page: Page) =>
	page.evaluate(() => {
		const focused = document.activeElement;
		if (!focused || focused === document.body) return '';
		// These are hidden, and what people see is the label or the chart around them.
		const seen = focused.matches('[type="checkbox"], [type="radio"], [type="range"]')
			? (focused.closest('label, [data-chart]') ?? focused)
			: focused;
		const { left, width, top, bottom } = seen.getBoundingClientRect();
		const clear = [top + 4, bottom - 4].every((y) => {
			const above = document.elementFromPoint(left + width / 2, y);
			return !!above && seen.contains(above);
		});
		return clear ? '' : seen.outerHTML.slice(0, 120);
	});
