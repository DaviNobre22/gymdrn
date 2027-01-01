import { expect, test } from 'vitest';
import { COMMON } from './common';
import list from './data/list.json';
import { GROUP_SECTIONS, GROUPS } from './groups';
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

test('the filter offers every muscle once, and "all" is what its part has', () => {
	const of = (groups: readonly (keyof typeof GROUPS)[]) => groups.flatMap((name) => GROUPS[name]);
	expect(GROUP_SECTIONS.flatMap(({ groups }) => of(groups)).sort()).toEqual([...MUSCLES].sort());
	for (const { all, groups } of GROUP_SECTIONS) {
		if (all) expect([...GROUPS[all]].sort()).toEqual([...of(groups)].sort());
	}
});

test('every common exercise is in the library, once', () => {
	const ids = new Set(list.map(({ id }) => id));
	expect(COMMON.filter((id) => !ids.has(id))).toEqual([]);
	expect(new Set(COMMON).size).toBe(COMMON.length);
});
