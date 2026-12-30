import { expect, test } from 'vitest';
import type { Kind, Routine, Workout } from '#lib/db/types.ts';
import { exercisesFrom, lastDone, rotation, setsLikeLast } from './routines.ts';

const routine = (id: string, order: number, name = id): Routine => ({
	...{ id, name, order, exercises: [], updatedAt: 1, deletedAt: null },
});
const workout = (name: string, finishedAt: number): Workout => ({
	...{ id: `${name}-${finishedAt}`, name, startedAt: finishedAt - 1, finishedAt },
	...{ exerciseIds: [], updatedAt: 1, deletedAt: null },
});
const set = (
	exerciseId: string,
	order: number,
	kind: Kind,
	[weight, reps, seconds]: (number | null)[],
	doneAt: number | null = 5,
) => ({
	...{ exerciseId, order, kind, doneAt },
	...{ weight: weight ?? null, reps: reps ?? null, seconds: seconds ?? null },
});

test('a workout becomes a plan: its done sets in order, with the loads that were lifted', () => {
	const result = exercisesFrom(
		['squat', 'pullups', 'gone', 'plank'],
		[
			set('squat', 1, 'weight', [90, 6]),
			set('squat', 0, 'weight', [80, 8]),
			set('squat', 2, 'weight', [95, 5], null),
			set('plank', 0, 'time', [null, null, 90]),
			set('pullups', 0, 'reps', [null, 12]),
		],
	);
	expect(result).toEqual([
		{
			exerciseId: 'squat',
			sets: [
				{ kind: 'weight', weight: 80, reps: 8, seconds: null },
				{ kind: 'weight', weight: 90, reps: 6, seconds: null },
			],
		},
		{ exerciseId: 'pullups', sets: [{ kind: 'reps', weight: null, reps: 12, seconds: null }] },
		{ exerciseId: 'plank', sets: [{ kind: 'time', weight: null, reps: null, seconds: 90 }] },
	]);
});

test('an exercise added to a routine leaves the weight to last time', () => {
	const last = [set('squat', 0, 'weight', [80, 8]), set('squat', 1, 'weight', [90, 6], null)];
	expect(setsLikeLast('squat', last)).toEqual([
		{ kind: 'weight', weight: null, reps: 8, seconds: null },
	]);
	expect(setsLikeLast('squat', [])).toEqual([]);
});

test('next is the routine after the last one done, going round', () => {
	const all = [routine('Push', 0), routine('Pull', 1), routine('Legs', 2)];
	const names = (finished: Workout[]) => rotation(all, finished).map(({ name }) => name);
	expect(names([])).toEqual(['Push', 'Pull', 'Legs']);
	expect(names([workout('Push', 9)])).toEqual(['Pull', 'Legs', 'Push']);
	expect(names([workout('Legs', 9), workout('Push', 8)])).toEqual(['Push', 'Pull', 'Legs']);
	// Other workouts in between do not count.
	expect(names([workout('', 10), workout('Run', 9), workout('Pull', 8)])).toEqual([
		'Legs',
		'Push',
		'Pull',
	]);
	expect(rotation([], [workout('Push', 9)])).toEqual([]);
});

test('last done is the newest finished workout of that name', () => {
	const finished = [workout('Pull', 9), workout('Push', 8), workout('Push', 3)];
	expect(lastDone(routine('a', 0, 'Push'), finished)).toBe(8);
	expect(lastDone(routine('b', 1, 'Legs'), finished)).toBeNull();
});
