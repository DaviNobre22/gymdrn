import 'fake-indexeddb/auto';
import { afterEach, expect, test } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import type { Database } from '#lib/db/types.ts';
import { recentExercises } from './picker';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1000 * DAY;
let db: Database;

async function open(workouts: { daysAgo: number; exercise: string; open?: boolean }[]) {
	db = await openDatabase(`picker-${crypto.randomUUID()}`);
	await db.save({
		workouts: workouts.map(({ daysAgo, exercise, open: isOpen }, index) => ({
			id: `${index}`,
			name: '',
			startedAt: NOW - daysAgo * DAY,
			finishedAt: isOpen ? 0 : NOW - daysAgo * DAY,
			exerciseIds: [exercise],
		})),
	});
}

afterEach(() => db.close());

test('the last workout comes first, without removed ones and the one under way', async () => {
	await open([
		{ daysAgo: 3, exercise: 'squat' },
		{ daysAgo: 1, exercise: 'bench' },
		{ daysAgo: 2, exercise: 'removed' },
		{ daysAgo: 0, exercise: 'now', open: true },
	]);
	await db.save({}, { workouts: ['2'] });
	expect(await recentExercises(db, NOW - 90 * DAY)).toEqual([['bench'], ['squat']]);
});

test('after a long break, the last 12 workouts still count', async () => {
	await open(Array.from({ length: 20 }, (_, i) => ({ daysAgo: 200 + i, exercise: `${i}` })));
	const found = await recentExercises(db, NOW - 90 * DAY);
	expect(found).toEqual(Array.from({ length: 12 }, (_, i) => [`${i}`]));
});

test('older workouts are left out when there are enough recent ones', async () => {
	await open([
		...Array.from({ length: 15 }, (_, i) => ({ daysAgo: i + 1, exercise: `${i}` })),
		{ daysAgo: 300, exercise: 'old' },
	]);
	expect(await recentExercises(db, NOW - 90 * DAY)).toHaveLength(15);
});
