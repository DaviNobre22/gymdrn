import 'fake-indexeddb/auto';
import { beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '#lib/db/database.ts';
import type { Database } from '#lib/db/types.ts';
import { MIGRATIONS } from '../db/migrations';
import { mealsOf } from './day';
import { changeDiet, putDayMeal, read, setDietRemoved } from './store';

let db: Database;
vi.mock('#lib/db/index.ts', () => ({ database: async () => db }));

let name = 0;
beforeEach(async () => {
	name++;
	db = await openDatabase(`nutrition-${name}`);
});

const rice = { id: 'rice', name: 'Rice', amount: 150, unit: 'g', kcal: 195, protein: 4 };
const lunch = { id: 'lunch', name: 'Lunch', foods: [rice] };
const dinner = { id: 'dinner', name: 'Dinner', foods: [{ ...rice, id: 'rice2' }] };
const start = { id: 'diet', name: 'Cut', meals: [lunch, dinner] };
const TODAY = '2027-01-01';

test('the first change makes the diet, and the next ones build on what is saved', async () => {
	await changeDiet(start, (diet) => ({ ...diet, name: 'Summer' }));
	// `start` is out of date by now, as it would be in a second tab.
	const diet = await changeDiet(start, (now) => ({ ...now, meals: [lunch] }));
	expect(diet).toMatchObject({ name: 'Summer', meals: [lunch], deletedAt: null });
	expect((await read(TODAY)).diet).toEqual(diet);
});

test('two meals ticked at the same moment are both kept', async () => {
	await changeDiet(start, (diet) => diet);
	await Promise.all([
		putDayMeal(TODAY, () => ({ ...lunch, eatenAt: 1 }), lunch.id),
		putDayMeal(TODAY, () => ({ ...dinner, eatenAt: 2 }), dinner.id),
	]);
	const { diet, day } = await read(TODAY);
	expect(mealsOf(diet, day).every((meal) => meal.eaten)).toBe(true);
});

test('past days keep what was eaten, and a new day starts from the diet', async () => {
	await changeDiet(start, (diet) => diet);
	await putDayMeal(TODAY, () => ({ ...lunch, eatenAt: 1 }), lunch.id);
	await changeDiet(start, (diet) => ({ ...diet, meals: [dinner] }));
	expect((await read(TODAY)).day?.meals).toMatchObject([{ id: 'lunch', foods: [rice] }]);
	const next = await read('2027-01-02');
	expect(next.day).toBeNull();
	expect(mealsOf(next.diet, next.day).map(({ id, eaten }) => [id, eaten])).toEqual([
		['dinner', false],
	]);
});

test('a removed diet can come back, and another one can take its place', async () => {
	await changeDiet(start, (diet) => diet);
	await setDietRemoved('diet', true);
	expect((await read(TODAY)).diet).toBeNull();
	await setDietRemoved('diet', false);
	expect((await read(TODAY)).diet?.meals).toHaveLength(2);
	await setDietRemoved('diet', true);
	await changeDiet({ ...start, id: 'other' }, (diet) => diet);
	expect((await read(TODAY)).diet?.id).toBe('other');
});

test('a number that is not a number is refused', async () => {
	const meals = [{ ...lunch, foods: [{ ...rice, kcal: Number.NaN }] }];
	await expect(changeDiet(start, (diet) => ({ ...diet, meals }))).rejects.toThrow();
	await expect(
		putDayMeal(TODAY, () => ({ ...lunch, ...meals[0], eatenAt: 1 }), lunch.id),
	).rejects.toThrow();
	expect(await read(TODAY)).toEqual({ diet: null, day: null });
});

test.each([1, 2])('a phone on version %i gets the diet without losing a workout', async (from) => {
	const old = await openDatabase(`upgrade-${from}`, MIGRATIONS.slice(0, from));
	await old.transact(['workouts'], 'readwrite', undefined, async (tx, done) => {
		const row = { id: 'w', name: 'Legs', startedAt: 1, finishedAt: 2, exerciseIds: [] };
		await Promise.all([
			tx.objectStore('workouts').put({ ...row, updatedAt: 1, deletedAt: null }),
			done,
		]);
	});
	old.close();
	db = await openDatabase(`upgrade-${from}`);
	expect((await db.finishedWorkouts())[0]?.name).toBe('Legs');
	await changeDiet(start, (diet) => diet);
	expect((await read(TODAY)).diet?.name).toBe('Cut');
});
