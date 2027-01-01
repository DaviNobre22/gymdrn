import { newId, openDatabase } from '../../src/lib/db/database';
import { fiveYears } from '../../src/lib/db/five-years';
import type { Changes } from '../../src/lib/db/types';
import type { DietMeal } from '../../src/lib/nutrition/food';

const WORKOUTS_PER_WRITE = 40;

/** Runs in the page. Returns how many workouts and sets were saved. */
async function seed(end: number) {
	const db = await openDatabase();
	const total = { workouts: 0, sets: 0 };
	let batch: Required<Pick<Changes, 'workouts' | 'sets'>> = { workouts: [], sets: [] };
	const flush = async () => {
		await db.save(batch);
		total.workouts += batch.workouts.length;
		total.sets += batch.sets.length;
		batch = { workouts: [], sets: [] };
	};
	for (const { workout, sets } of fiveYears({ end, seed: 1 })) {
		batch.workouts.push(workout);
		batch.sets.push(...sets);
		if (batch.workouts.length === WORKOUTS_PER_WRITE) await flush();
	}
	await flush();
	db.close();
	return total;
}

type DietContent = { id: string; name: string; meals: DietMeal[] };

/** Saves a diet as the app does, without its screens. */
async function addDiet(diet: DietContent) {
	const db = await openDatabase();
	await db.transact(['diets'], 'readwrite', undefined, async (tx, done) => {
		await Promise.all([
			tx.objectStore('diets').put({ ...diet, updatedAt: Date.now(), deletedAt: null }),
			done,
		]);
	});
	db.close();
}

const FIVE_YEARS = 365 * 5;

/** Five years of days in which every meal of 4 foods was ticked. Returns how many days. */
async function seedDays(end: number) {
	const db = await openDatabase();
	const ids = (count: number) => Array.from({ length: count }, () => newId());
	const diet = ids(5).map((id, i) => ({
		id,
		name: `Meal number ${i}`,
		foods: ids(4).map((foodId, n) => ({
			...{ id: foodId, name: `Grilled chicken breast ${n}`, amount: 150, unit: 'g' },
			...{ kcal: 248 + n, protein: 46.5 },
		})),
	}));
	await db.transact(['days'], 'readwrite', undefined, async (tx, done) => {
		for (let back = 1; back <= FIVE_YEARS; back++) {
			const at = end - back * 86_400_000;
			const meals = diet.map((meal) => ({ ...meal, eatenAt: at, updatedAt: at }));
			const id = new Date(at).toISOString().slice(0, 10);
			void tx.objectStore('days').put({ id, meals, updatedAt: at });
		}
		await done;
	});
	db.close();
	return FIVE_YEARS;
}

const api = { addDiet, newId, openDatabase, seed, seedDays };

declare global {
	var gymdrnDatabase: typeof api;
}

export { addDiet, newId, openDatabase, seed, seedDays };
