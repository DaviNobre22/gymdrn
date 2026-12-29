import { expect, test } from 'vitest';
import type { Exercise } from '../exercises/types';
import type { HevyExercise } from './hevy';
import { reviewRows, toMatches } from './review';

const exercise = (id: string, name: string, more: Partial<Exercise> = {}): Exercise => ({
	...{ id, en: name, pt: name, kind: 'weight', equipment: null },
	...{ primary: [], secondary: [], custom: false },
	...more,
});
const press = exercise('Leg_Press', 'Leg Press');
const squat = exercise('Barbell_Squat', 'Barbell Squat');
const plank = exercise('Plank', 'Plank', { kind: 'time' });
const mine = exercise('mine', 'My sled', { custom: true });
const all = [press, squat, plank, mine];

const found = (name: string, more: Partial<HevyExercise> = {}): HevyExercise => ({
	...{ name, kind: 'weight', sets: 3 },
	...more,
});
const none = new Map<string, never>();
const ids = (...args: Parameters<typeof reviewRows>) =>
	reviewRows(...args).map(({ exercise, suggestion }) => [
		exercise?.id ?? null,
		suggestion?.id ?? null,
	]);

test('matches by itself what is surely the same, and leaves the rest as own', () => {
	const rows = reviewRows([found('Sled'), found('Leg Press', { sets: 2 })], none, none, all);
	expect(rows).toEqual([
		{ name: 'Sled', kind: 'weight', sets: 3, exercise: null, suggestion: null },
		{ name: 'Leg Press', kind: 'weight', sets: 2, exercise: press, suggestion: press },
	]);
	expect(toMatches(rows)).toEqual(new Map([['Leg Press', 'Leg_Press']]));
});

test('what was chosen in an earlier import beats the automatic match', () => {
	const remembered = new Map([['Leg Press', 'mine']]);
	expect(ids([found('Leg Press')], remembered, none, all)).toEqual([['mine', 'mine']]);
});

test('an own exercise deleted since stays own instead of being matched again', () => {
	const remembered = new Map([['Leg Press', 'hevy-0123']]);
	expect(ids([found('Leg Press')], remembered, none, all)).toEqual([[null, null]]);
});

test('an earlier match that is gone or measured another way is ignored', () => {
	for (const id of ['gone', 'Plank']) {
		expect(ids([found('Leg Press')], new Map([['Leg Press', id]]), none, all)).toEqual([
			['Leg_Press', 'Leg_Press'],
		]);
		expect(ids([found('Sled')], new Map([['Sled', id]]), none, all)).toEqual([[null, null]]);
	}
});

test('a pick beats everything, and the suggestion stays to go back to', () => {
	const remembered = new Map([['Leg Press', 'mine']]);
	const pick = (id: string | null) => new Map([['Leg Press', id]]);
	expect(ids([found('Leg Press')], remembered, pick('Barbell_Squat'), all)).toEqual([
		['Barbell_Squat', 'mine'],
	]);
	const own = reviewRows([found('Leg Press')], remembered, pick(null), all);
	expect(own[0]).toMatchObject({ exercise: null, suggestion: { id: 'mine' } });
	expect(toMatches(own).size).toBe(0);
	// Deleted on another phone after it was picked, or not measured the same way.
	for (const id of ['gone', 'Plank']) {
		expect(ids([found('Leg Press')], remembered, pick(id), all)).toEqual([['mine', 'mine']]);
	}
});
