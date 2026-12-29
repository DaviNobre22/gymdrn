import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { still } from './motion';

/** Scans the screen as it stays: text that is still fading in has too little contrast. */
export async function scan(page: Page) {
	await still(page);
	return new AxeBuilder({ page }).analyze();
}
