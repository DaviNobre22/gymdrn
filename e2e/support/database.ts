import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, chromium, devices, type Page } from '@playwright/test';
import { build, type Rolldown } from 'vite';

/** The day the generated history ends. */
export const HISTORY_END = Date.UTC(2026, 11, 27, 18);

let bundle: Promise<string> | undefined;

/** The database code as one script, so tests can use it without the app shipping a way in. */
function script(): Promise<string> {
	bundle ??= build({
		configFile: false,
		logLevel: 'error',
		build: {
			write: false,
			lib: { entry: 'e2e/support/page-database.ts', formats: ['iife'], name: 'gymdrnDatabase' },
		},
	}).then((result) => {
		const [output] = Array.isArray(result) ? result : [result as Rolldown.RolldownOutput];
		return output?.output[0].code ?? '';
	});
	return bundle;
}

/** Makes `gymdrnDatabase` available to `page.evaluate`. */
export async function addDatabase(page: Page) {
	await page.evaluate(`${await script()}; globalThis.gymdrnDatabase = gymdrnDatabase;`);
}

/** Fills the app's database with 5 years of workouts, through the same code the app uses. */
export async function seedFiveYears(page: Page) {
	await addDatabase(page);
	return page.evaluate((end) => gymdrnDatabase.seed(end), HISTORY_END);
}

/** A browser profile on disk, so the app can be really closed and opened again. */
export async function openPhone(baseURL: string | undefined) {
	const profile = await mkdtemp(join(tmpdir(), 'gymdrn-'));
	let context: BrowserContext | undefined;
	const open = async () => {
		await context?.close();
		context = await chromium.launchPersistentContext(profile, {
			...devices['Pixel 7'],
			channel: 'chrome',
			baseURL,
		});
		return { context, page: context.pages()[0] ?? (await context.newPage()) };
	};
	const dispose = async () => {
		await context?.close();
		await rm(profile, { recursive: true, force: true, maxRetries: 5 });
	};
	return { open, dispose };
}
