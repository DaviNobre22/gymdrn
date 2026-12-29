import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, type Page, test } from '@playwright/test';

// The limits from README.md. Raising one is a product decision, not a fix.
const KB = 1000;
const FIRST_LOAD_CODE = 84.5 * KB;
const FIRST_DOWNLOAD = 1000 * KB;
const INSTALLED_STORAGE = 5000 * KB;
const HEAP = 20_000 * KB;
const OPEN_MS = 1000;
const MID_RANGE_PHONE = 4; // CPU slowdown compared with this computer

const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** Runs in the page. The entry can arrive just after the heading does, so wait for it. */
function firstPaint(): Promise<number> {
	return new Promise((done) => {
		new PerformanceObserver((list) => {
			const entry = list.getEntriesByName('first-contentful-paint')[0];
			if (entry) done(entry.startTime);
		}).observe({ type: 'paint', buffered: true });
	});
}

async function openInstalled(page: Page) {
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	await page.reload();
	await expect(heading(page)).toBeVisible();
	expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test.describe('first visit', () => {
	test.use({ serviceWorkers: 'block' });

	test('app code stays under its limit', async ({ page }) => {
		const bodies: Promise<Buffer>[] = [];
		page.on('response', (response) => {
			if (/\.(js|css)$/.test(new URL(response.url()).pathname)) bodies.push(response.body());
		});
		await page.goto('/', { waitUntil: 'networkidle' });
		await expect(heading(page)).toBeVisible();

		const sizes = (await Promise.all(bodies)).map((body) => gzipSync(body).length);
		const total = sizes.reduce((sum, size) => sum + size, 0);
		console.log(`first load code: ${(total / KB).toFixed(1)} KB`);
		expect(total).toBeGreaterThan(0);
		expect(total).toBeLessThanOrEqual(FIRST_LOAD_CODE);
	});
});

test('everything downloaded at install stays under its limit', async () => {
	const entries = await readdir('build', { recursive: true, withFileTypes: true });
	const files = entries.filter((entry) => entry.isFile());
	const sizes = await Promise.all(
		files.map(async (file) => gzipSync(await readFile(join(file.parentPath, file.name))).length),
	);
	const total = sizes.reduce((sum, size) => sum + size, 0);
	console.log(`first download: ${(total / KB).toFixed(1)} KB`);
	expect(total).toBeLessThanOrEqual(FIRST_DOWNLOAD);
});

test('opens any page with no signal, fast, on a slow CPU', async ({ page, context }) => {
	await openInstalled(page);
	const cdp = await context.newCDPSession(page);
	// Otherwise the browser's own cache could hide a file the service worker failed to save.
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: MID_RANGE_PHONE });

	// Best of three: a busy machine only ever makes a run slower.
	const times: number[] = [];
	for (let run = 0; run < 3; run++) {
		await page.reload();
		await expect(heading(page)).toBeVisible();
		times.push(await page.evaluate(firstPaint));
	}
	await page.goto('/any/deep/address');
	await expect(page.getByRole('heading')).toBeVisible();
	console.log(`offline open: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`);
	expect(Math.min(...times)).toBeLessThan(OPEN_MS);
});

test('memory and storage stay under their limits', async ({ page, context }) => {
	await openInstalled(page);
	const cdp = await context.newCDPSession(page);
	await cdp.send('HeapProfiler.collectGarbage');
	const { usedSize } = await cdp.send('Runtime.getHeapUsage');
	const storage = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
	console.log(`heap: ${(usedSize / 1e6).toFixed(1)} MB, storage: ${(storage / 1e6).toFixed(2)} MB`);
	expect(usedSize).toBeLessThanOrEqual(HEAP);
	expect(storage).toBeGreaterThan(0);
	expect(storage).toBeLessThanOrEqual(INSTALLED_STORAGE);
});

test('missing files and API addresses are never answered with the app page', async ({
	request,
}) => {
	for (const path of ['/api/unknown', '/_app/immutable/gone.js']) {
		expect((await request.get(path)).status()).toBe(404);
	}
});
