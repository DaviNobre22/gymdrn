export interface Food {
	id: string;
	name: string;
	/** What `kcal` and `protein` are for, such as 150 g or 2 slices. Null when nobody measured it. */
	amount: number | null;
	unit: string;
	kcal: number;
	protein: number;
}

export interface Total {
	kcal: number;
	protein: number;
}

export interface DietMeal {
	id: string;
	name: string;
	foods: Food[];
}

export function total(foods: readonly Food[]): Total {
	const sum = (key: keyof Total) => oneDecimal(foods.reduce((all, food) => all + food[key], 0));
	return { kcal: sum('kcal'), protein: sum('protein') };
}

function oneDecimal(value: number): number {
	return Math.round(value * 10) / 10;
}

/** The same food in another amount: kcal and protein follow in proportion. */
export function inAmount(food: Food, amount: number): Food {
	if (!food.amount) return { ...food, amount };
	const ratio = amount / food.amount;
	return {
		...food,
		amount,
		kcal: Math.round(food.kcal * ratio),
		protein: oneDecimal(food.protein * ratio),
	};
}
