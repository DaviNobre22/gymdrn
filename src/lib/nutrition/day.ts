import { type DietMeal, type Food, type Total, total } from './food.ts';

export type { Food } from './food.ts';

/** Saved as one record. The one being followed is the live one changed last. */
export interface Diet {
	id: string;
	name: string;
	meals: DietMeal[];
	updatedAt: number;
	deletedAt: number | null;
}

/** A meal the person ticked or changed on one day, with its own copy of the food. */
export interface DayMeal {
	id: string;
	name: string;
	foods: Food[];
	eatenAt: number | null;
	/** The food is only for this day, so a change of the diet leaves it alone. */
	changed?: true;
	/** Food outside the diet. */
	extra?: true;
	updatedAt: number;
}

/** Saved on the first tick or change. Only has the meals that were touched: the rest is the diet. */
export interface Day {
	/** The date on the phone, such as 2027-01-31. */
	id: string;
	meals: DayMeal[];
	updatedAt: number;
}

export interface Meal {
	id: string;
	name: string;
	foods: Food[];
	eaten: boolean;
	changed: boolean;
	extra: boolean;
}

export function dayId(date: Date): string {
	const two = (value: number) => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

const shown = (meal: DayMeal): Meal => ({
	id: meal.id,
	name: meal.name,
	foods: meal.foods,
	eaten: meal.eatenAt !== null,
	changed: !!meal.changed,
	extra: !!meal.extra,
});

/** The day as it is shown: the diet, with what was eaten or changed in its place. */
export function mealsOf(diet: Diet | null, day: Day | null): Meal[] {
	const touched = new Map(
		day?.meals
			.filter((meal) => meal.eatenAt !== null || (meal.changed && !meal.extra))
			.map((meal) => [meal.id, meal]),
	);
	const planned = (diet?.meals ?? []).map((meal): Meal => {
		const own = touched.get(meal.id);
		touched.delete(meal.id);
		return own ? shown(own) : { ...meal, eaten: false, changed: false, extra: false };
	});
	const others = [...touched.values()].filter((meal) => meal.eatenAt !== null).map(shown);
	return [...planned.filter((meal) => meal.foods.length || meal.changed), ...others];
}

export const target = (diet: Diet | null): Total =>
	total((diet?.meals ?? []).flatMap((meal) => meal.foods));

export const eatenTotal = (meals: readonly Meal[]): Total =>
	total(meals.filter((meal) => meal.eaten).flatMap((meal) => meal.foods));
