import { expect, test } from 'vitest';
import { type Day, type DayMeal, type Diet, dayId, type Food, mealsOf, target } from './day';
import { inAmount, total } from './food';
import { readNumber } from './number';

const food = (name: string, kcal: number, protein = 10): Food => ({
	...{ id: name, name, amount: 100, unit: 'g', kcal, protein },
});
const diet = (meals: Diet['meals']): Diet => ({
	...{ id: 'diet', name: 'Cut', meals, updatedAt: 1, deletedAt: null },
});
const day = (...meals: Partial<DayMeal>[]): Day => ({
	id: '2027-01-01',
	updatedAt: 1,
	meals: meals.map((meal) => ({
		...{ id: 'lunch', name: 'Lunch', foods: [], eatenAt: null, updatedAt: 1, ...meal },
	})),
});
const breakfast = { id: 'breakfast', name: 'Breakfast', foods: [food('Eggs', 200)] };
const lunch = { id: 'lunch', name: 'Lunch', foods: [food('Rice', 300)] };

test('a day without changes is the diet, without the meals that have no food', () => {
	const empty = { id: 'snack', name: 'Snack', foods: [] };
	const meals = mealsOf(diet([breakfast, empty, lunch]), null);
	expect(meals.map(({ id, eaten }) => [id, eaten])).toEqual([
		['breakfast', false],
		['lunch', false],
	]);
});

test('a meal already ticked stays as it was eaten when the diet changes', () => {
	const eaten = day({ foods: [food('Rice', 300)], eatenAt: 5 });
	const changed = diet([breakfast, { ...lunch, name: 'Late lunch', foods: [food('Pasta', 500)] }]);
	expect(mealsOf(changed, eaten)[1]).toMatchObject({
		...{ name: 'Lunch', eaten: true, foods: [{ name: 'Rice' }] },
	});
	// Even when the diet no longer has it, or there is no diet at all.
	expect(mealsOf(diet([breakfast]), eaten).map((meal) => meal.id)).toEqual(['breakfast', 'lunch']);
	expect(mealsOf(null, eaten).map((meal) => meal.id)).toEqual(['lunch']);
});

test('a meal not ticked follows the diet, unless it was changed for today', () => {
	const pasta = diet([{ ...lunch, foods: [food('Pasta', 500)] }]);
	const unticked = day({ foods: lunch.foods });
	expect(mealsOf(pasta, unticked)[0]?.foods[0]?.name).toBe('Pasta');
	const changed = day({ foods: [food('Pizza', 700)], changed: true });
	expect(mealsOf(pasta, changed)[0]?.foods[0]?.name).toBe('Pizza');
	expect(mealsOf(diet([breakfast]), changed).map((meal) => meal.id)).toEqual(['breakfast']);
});

test('food outside the diet comes last, and leaves when it was not eaten after all', () => {
	const extra = { id: 'x', name: '', foods: [food('Cake', 400)], extra: true as const };
	const meals = mealsOf(diet([lunch]), day({ ...extra, eatenAt: 5 }));
	expect(meals.map(({ id, extra }) => [id, extra])).toEqual([
		['lunch', false],
		['x', true],
	]);
	expect(mealsOf(diet([lunch]), day({ ...extra, eatenAt: null }))).toHaveLength(1);
});

test('the target is the whole diet, whatever today became', () => {
	expect(target(diet([breakfast, lunch]))).toEqual({ kcal: 500, protein: 20 });
});

test('a day is the one on the phone, not the one in London', () => {
	expect(dayId(new Date(2027, 0, 1, 0, 1))).toBe('2027-01-01');
	expect(dayId(new Date(2027, 0, 1, 23, 59))).toBe('2027-01-01');
});

test('kcal and protein follow the amount', () => {
	const rice = { ...food('Rice', 195, 4), amount: 150 };
	expect(inAmount(rice, 200)).toMatchObject({ amount: 200, kcal: 260, protein: 5.3 });
	expect(inAmount({ ...rice, amount: null }, 200)).toMatchObject({ amount: 200, kcal: 195 });
});

test('totals have no rounding dust', () => {
	expect(total([food('a', 0.1, 0.1), food('b', 0.2, 0.2)])).toEqual({ kcal: 0.3, protein: 0.3 });
});

test('thousands are read as the app shows them, in both languages', () => {
	expect(['1.200', '1,200', '1.234.567', '1.234,5', '0,125', '1,25'].map(readNumber)).toEqual([
		...[1200, 1200, 1_234_567, 1234.5, 0.125, 1.25],
	]);
});

test('numbers are typed with a comma or a point', () => {
	expect([' 1,5', '1.5', '20', '', 'x', '-1', '1,5,5'].map(readNumber)).toEqual([
		...[1.5, 1.5, 20, null, null, null, null],
	]);
});
