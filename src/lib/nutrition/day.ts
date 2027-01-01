export interface Food {
	id: string;
	name: string;
	kcal: number;
	protein: number;
}

export interface Meal {
	id: string;
	name: string;
	foods: Food[];
	eaten: boolean;
	/** Set while an agent's change for today can still be undone. */
	agent?: { name: string; before: Food[] };
}

export interface Total {
	kcal: number;
	protein: number;
}

export function total(foods: readonly Food[]): Total {
	return foods.reduce(
		(sum, food) => ({ kcal: sum.kcal + food.kcal, protein: sum.protein + food.protein }),
		{ kcal: 0, protein: 0 },
	);
}

export function eatenTotal(meals: readonly Meal[]): Total {
	return total(meals.filter((meal) => meal.eaten).flatMap((meal) => meal.foods));
}

const WEEK = 7;

const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** One scale reading moves 1 to 2 kg with water alone, so the goal looks at the last 7. */
export function averages(weights: readonly number[]): number[] {
	return weights.map((_, i) => mean(weights.slice(Math.max(0, i - WEEK + 1), i + 1)));
}

/** Whole weeks until `goal` at the pace of the last 4 weeks, or null when not getting closer. */
export function weeksLeft(daily: readonly number[], goal: number): number | null {
	const trend = averages(daily);
	const now = trend.at(-1);
	const span = Math.min(28, trend.length - WEEK);
	const before = trend[trend.length - 1 - span];
	if (now === undefined || before === undefined || span < WEEK) return null;
	const perWeek = ((now - before) / span) * WEEK;
	const weeks = (goal - now) / perWeek;
	return weeks > 0 && weeks < 104 ? Math.ceil(weeks) : null;
}
