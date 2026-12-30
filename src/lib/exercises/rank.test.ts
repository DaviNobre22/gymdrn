import { expect, test } from 'vitest';
import { COMMON } from './common';
import list from './data/list.json';
import { GROUPS } from './groups';
import { rankUsed } from './rank';
import { MUSCLES } from './types';

const push = ['bench', 'incline', 'triceps'];
const legs = ['squat', 'leg press', 'calves'];

test('what is done most often comes first, and lately counts more', () => {
	expect(rankUsed([['squat'], ['bench'], ['bench']], [])).toEqual(['bench', 'squat']);
	expect(rankUsed([['squat'], ['bench']], [])).toEqual(['squat', 'bench']);
	expect(rankUsed([], ['bench'])).toEqual([]);
});

test('with a workout under way, what usually goes with it comes first and what is in it last', () => {
	// The last workouts were legs, but this one started with the bench press.
	const ranked = rankUsed([legs, push, legs, push, legs], ['bench']);
	expect(ranked).toEqual(['incline', 'triceps', 'squat', 'leg press', 'calves', 'bench']);
});

test('every muscle is in one group of the filter', () => {
	expect(Object.values(GROUPS).flat().sort()).toEqual([...MUSCLES].sort());
});

test('every common exercise is in the library, once', () => {
	const ids = new Set(list.map(({ id }) => id));
	expect(COMMON.filter((id) => !ids.has(id))).toEqual([]);
	expect(new Set(COMMON).size).toBe(COMMON.length);
});
