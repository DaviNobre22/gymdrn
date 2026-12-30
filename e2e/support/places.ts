import type { Page } from '@playwright/test';
import { addDatabase } from './database';

/** An open workout, a past one and a routine, each with 3 sets of two exercises. */
export async function seed(page: Page, { open = true } = {}) {
	await page.goto('/settings');
	await addDatabase(page);
	await page.evaluate(async (open) => {
		const db = await gymdrnDatabase.openDatabase();
		const day = 86_400_000;
		const exerciseIds = ['Barbell_Squat', 'Pullups', 'Plank', 'Crunches'];
		const numbers = (index: number) => ({
			...{ kind: 'weight' as const, weight: 80, reps: 5 + index, seconds: null },
		});
		const setsOf = (workoutId: string, doneAt: number | null) =>
			exerciseIds.flatMap((exerciseId) =>
				[0, 1, 2].map((order) => ({
					...{ id: `${workoutId}-${exerciseId}-${order}`, workoutId, exerciseId, order, doneAt },
					...numbers(order),
				})),
			);
		const ended = Date.now() - day;
		await db.save({
			workouts: [
				{ id: 'past', name: 'Legs', exerciseIds, startedAt: ended - 3_600_000, finishedAt: ended },
				...(open
					? [{ id: 'open', name: 'Now', exerciseIds, startedAt: Date.now(), finishedAt: 0 }]
					: []),
			],
			sets: [...setsOf('past', ended - 60_000), ...(open ? setsOf('open', null) : [])],
			routines: [
				{
					...{ id: 'routine', name: 'Pull', order: 0 },
					exercises: exerciseIds.map((exerciseId) => ({
						exerciseId,
						sets: [0, 1, 2].map(numbers),
					})),
				},
			],
		});
		db.close();
	}, open);
}
