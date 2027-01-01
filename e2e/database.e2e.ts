import { expect, test } from '@playwright/test';
import { addDatabase, HISTORY_END, openPhone, seedFiveYears } from './support/database';

// The limits from README.md. Raising one is a product decision, not a fix.
const MB = 1e6;
const STORAGE_AFTER_5_YEARS = 25 * MB;
const HEAP = 20 * MB;

test('workouts, sets, routines and custom exercises survive a reload and closing the app', async ({
	baseURL,
}) => {
	const phone = await openPhone(baseURL);
	try {
		let { page } = await phone.open();
		await page.goto('/workout');
		await addDatabase(page);
		const saved = await page.evaluate(async () => {
			const { newId, openDatabase } = gymdrnDatabase;
			const db = await openDatabase();
			const ids = { workouts: newId(), sets: newId(), routines: newId(), customExercises: newId() };
			await db.save({
				workouts: [
					{ id: ids.workouts, name: 'Push A', startedAt: 1, finishedAt: 0, exerciseIds: ['bench'] },
				],
				sets: [
					{
						id: ids.sets,
						workoutId: ids.workouts,
						exerciseId: 'bench',
						order: 0,
						kind: 'weight',
						weight: 82.5,
						reps: 8,
						seconds: null,
						doneAt: 2,
					},
				],
				routines: [{ id: ids.routines, name: 'Push A', order: 0, exercises: [] }],
				customExercises: [
					{
						id: ids.customExercises,
						name: 'Sled push',
						kind: 'time',
						equipment: null,
						primaryMuscles: [],
						secondaryMuscles: [],
						notes: '',
					},
				],
			});
			// Not closed on purpose: closing the app gives no warning.
			return ids;
		});

		const read = async () => {
			await addDatabase(page);
			return page.evaluate(async (ids) => {
				const db = await gymdrnDatabase.openDatabase();
				return {
					open: (await db.openWorkout())?.id,
					weight: (await db.setsOf(ids.workouts))[0]?.weight,
					routine: (await db.get('routines', ids.routines))?.name,
					custom: (await db.get('customExercises', ids.customExercises))?.name,
				};
			}, saved);
		};
		const expected = { open: saved.workouts, weight: 82.5, routine: 'Push A', custom: 'Sled push' };

		await page.reload();
		expect(await read()).toEqual(expected);
		({ page } = await phone.open());
		await page.goto('/workout');
		expect(await read()).toEqual(expected);
	} finally {
		await phone.dispose();
	}
});

test('5 years of workouts and days of food stay under the storage and memory limits', async ({
	baseURL,
}) => {
	test.setTimeout(90_000);
	const phone = await openPhone(baseURL);
	try {
		const first = await phone.open();
		await first.page.goto('/workout');
		await first.page.evaluate(() => navigator.serviceWorker.ready);
		expect(await seedFiveYears(first.page)).toEqual({ workouts: 1040, sets: 26_000 });
		const days = await first.page.evaluate((end) => gymdrnDatabase.seedDays(end), HISTORY_END);
		expect(days).toBe(1825);
		// Far more routines than anyone keeps, each with the version that undoes an agent's changes.
		await first.page.evaluate(async () => {
			const exercises = Array.from({ length: 10 }, (_, index) => ({
				exerciseId: `Exercise_Number_${index}`,
				sets: Array.from({ length: 5 }, () => ({
					...{ kind: 'weight' as const, weight: 82.5, reps: 8, seconds: null },
				})),
			}));
			const routines = Array.from({ length: 50 }, (_, order) => {
				const version = { name: `Routine ${order}`, exercises };
				const mine = { ...version, updatedAt: 1000, deleted: false };
				const times = Array.from({ length: 200 }, (_, index) => 1_800_000_000_000 + index);
				return { id: `r${order}`, order, ...version, agent: { name: 'Claude', times, mine } };
			});
			const db = await gymdrnDatabase.openDatabase();
			await db.save({ routines });
			db.close();
		});
		const usage = (page: typeof first.page) =>
			page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
		const seeded = await usage(first.page);

		// Open again, so the heap holds what the app loads and not what the seeding left behind.
		const { page, context } = await phone.open();
		await page.goto('/workout');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.waitForLoadState('networkidle');
		const cdp = await context.newCDPSession(page);
		await cdp.send('HeapProfiler.collectGarbage');
		const { usedSize } = await cdp.send('Runtime.getHeapUsage');
		// What the phone keeps. Writing 5 years in seconds leaves files that Chrome tidies up soon after
		// the next open, and it counts a database only once something has opened it.
		await addDatabase(page);
		await page.evaluate(async () => (await gymdrnDatabase.openDatabase()).openWorkout());
		await page.waitForTimeout(2000);
		const storage = await usage(page);
		console.log(
			`5 years: heap ${(usedSize / MB).toFixed(1)} MB, storage ${(storage / MB).toFixed(1)} MB (${(seeded / MB).toFixed(1)} while seeding)`,
		);
		expect(storage).toBeGreaterThan(1 * MB);
		expect(storage).toBeLessThanOrEqual(STORAGE_AFTER_5_YEARS);
		expect(usedSize).toBeLessThanOrEqual(HEAP);
	} finally {
		await phone.dispose();
	}
});
