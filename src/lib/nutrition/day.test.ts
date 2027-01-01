import { expect, test } from 'vitest';
import { averages, eatenTotal, weeksLeft } from './day';
import { sampleDay, sampleGoal, sampleWeights } from './sample';

test('only eaten meals count', () => {
	expect(eatenTotal(sampleDay('en'))).toEqual({ kcal: 540, protein: 31 });
});

test('the average looks at the last 7 readings only', () => {
	expect(averages([90, 80, 80, 80, 80, 80, 80, 80]).at(-1)).toBe(80);
});

test('weeks left follow the pace, and are not guessed when moving away', () => {
	expect(weeksLeft(sampleWeights, sampleGoal)).toBeGreaterThan(0);
	expect(weeksLeft([...sampleWeights].reverse(), sampleGoal)).toBeNull();
	expect(weeksLeft([80, 79], 78)).toBeNull();
});
