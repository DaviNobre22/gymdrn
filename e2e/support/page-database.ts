import { newId, openDatabase } from '../../src/lib/db/database';
import { fiveYears } from '../../src/lib/db/five-years';
import type { Changes } from '../../src/lib/db/types';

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

const api = { newId, openDatabase, seed };

declare global {
	var gymdrnDatabase: typeof api;
}

export { newId, openDatabase, seed };
