import { expect, test } from 'vitest';
import type { Workout } from '#lib/db/types.ts';
import { doneToday } from './workout';

const at = (day: number, hour: number) => new Date(2027, 0, day, hour).getTime();
const workout = (finishedAt: number) => ({ id: `${finishedAt}`, finishedAt }) as Workout;

test('only a workout finished today counts as done', () => {
	const last = workout(at(2, 1));
	expect(doneToday([last, workout(at(1, 20))], at(2, 23))).toBe(last);
	expect(doneToday([workout(at(1, 23))], at(2, 1))).toBeNull();
	expect(doneToday([], at(2, 1))).toBeNull();
});
