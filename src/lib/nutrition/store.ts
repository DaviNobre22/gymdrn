import { database } from '#lib/db/index.ts';
import type { Day, DayMeal, Diet } from './day.ts';
import type { Food } from './food.ts';

const STRICT = { durability: 'strict' } as const;

function assertValid(meals: readonly { foods: readonly Food[] }[]): void {
	const numbers = meals.flatMap(({ foods }) => foods.flatMap((f) => [f.amount, f.kcal, f.protein]));
	if (numbers.some((value) => value !== null && !(Number.isFinite(value) && value >= 0))) {
		throw new Error('Invalid number');
	}
}

const after = (previous: number | undefined) => Math.max(Date.now(), (previous ?? 0) + 1);

const current = (diets: readonly Diet[]): Diet | null =>
	diets
		.filter((diet) => diet.deletedAt === null)
		.reduce<Diet | null>((a, b) => (a && a.updatedAt >= b.updatedAt ? a : b), null);

export async function read(dayId: string): Promise<{ diet: Diet | null; day: Day | null }> {
	const db = await database();
	return db.transact(['diets', 'days'], 'readonly', undefined, async (tx) => {
		const [diets, day] = await Promise.all([
			tx.objectStore('diets').getAll() as Promise<Diet[]>,
			tx.objectStore('days').get(dayId) as Promise<Day | undefined>,
		]);
		return { diet: current(diets), day: day ?? null };
	});
}

export type DietContent = Pick<Diet, 'id' | 'name' | 'meals'>;

/** Changes the diet as it is saved now. `start` is what it begins as when it isn't saved yet. */
export async function changeDiet(
	start: DietContent,
	change: (diet: DietContent) => DietContent,
): Promise<Diet> {
	const db = await database();
	return db.transact(['diets'], 'readwrite', STRICT, async (tx, done) => {
		const store = tx.objectStore('diets');
		const saved = (await store.get(start.id)) as Diet | undefined;
		const { name, meals } = change(saved ?? start);
		assertValid(meals);
		const updatedAt = after(saved?.updatedAt);
		const next: Diet = { id: start.id, name, meals, updatedAt, deletedAt: null };
		await Promise.all([store.put(next), done]);
		return next;
	});
}

export async function setDietRemoved(id: string, removed: boolean): Promise<void> {
	const db = await database();
	await db.transact(['diets'], 'readwrite', STRICT, async (tx, done) => {
		const store = tx.objectStore('diets');
		const saved = (await store.get(id)) as Diet | undefined;
		if (!saved) throw new Error(`No diet ${id}`);
		const updatedAt = after(saved.updatedAt);
		const next: Diet = { ...saved, updatedAt, deletedAt: removed ? updatedAt : null };
		await Promise.all([store.put(next), done]);
	});
}

/** Saves one meal of a day, made from how it is saved now. The other meals stay as they are. */
export async function putDayMeal(
	dayId: string,
	make: (saved: DayMeal | undefined) => Omit<DayMeal, 'updatedAt'>,
	mealId: string,
): Promise<Day> {
	const db = await database();
	return db.transact(['days'], 'readwrite', STRICT, async (tx, done) => {
		const store = tx.objectStore('days');
		const saved = (await store.get(dayId)) as Day | undefined;
		const before = saved?.meals ?? [];
		const at = before.findIndex((other) => other.id === mealId);
		const meal = make(before[at]);
		assertValid([meal]);
		const next = { ...meal, updatedAt: after(before[at]?.updatedAt) };
		const day: Day = {
			id: dayId,
			meals: at < 0 ? [...before, next] : before.with(at, next),
			updatedAt: after(saved?.updatedAt),
		};
		await Promise.all([store.put(day), done]);
		return day;
	});
}
