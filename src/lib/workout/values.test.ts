import { expect, test } from 'vitest';
import { formatTime, formatWeight, parseReps, parseTime, parseWeight } from './values';

// null: nothing typed. undefined: typed, but not a number that can be logged.

test('weight takes a comma or a point and up to 2 decimals', () => {
	expect(parseWeight('82,5')).toBe(82.5);
	expect(parseWeight('82.5')).toBe(82.5);
	expect(parseWeight(' 100 ')).toBe(100);
	expect(parseWeight('1,25')).toBe(1.25);
	expect(parseWeight('0')).toBe(0);
	expect(parseWeight('80,')).toBe(80);
	expect(parseWeight(',5')).toBe(0.5);
	expect(parseWeight('')).toBeNull();
	expect(parseWeight('  ')).toBeNull();
	for (const text of ['abc', '-5', '1.000,5', '82.555', '1e3', 'Infinity', ',', '10000', '8 0']) {
		expect(parseWeight(text), text).toBeUndefined();
	}
});

test('reps are whole numbers from 1', () => {
	expect(parseReps('8')).toBe(8);
	expect(parseReps(' 12 ')).toBe(12);
	expect(parseReps('')).toBeNull();
	for (const text of ['0', '-1', '8.5', '8,5', 'x', '10000', '1e2']) {
		expect(parseReps(text), text).toBeUndefined();
	}
});

test('time is minutes and seconds, either of them alone too', () => {
	expect(parseTime('1', '30')).toBe(90);
	expect(parseTime('', '45')).toBe(45);
	expect(parseTime('2', '')).toBe(120);
	expect(parseTime('', '90')).toBe(90);
	expect(parseTime('0', '05')).toBe(5);
	expect(parseTime('', ' ')).toBeNull();
	for (const [minutes, seconds] of [
		['0', '0'],
		['', '0'],
		['x', '30'],
		['1', '-5'],
		['1.5', ''],
		['10000', ''],
	] as const) {
		expect(parseTime(minutes, seconds), `${minutes}:${seconds}`).toBeUndefined();
	}
});

test('numbers are written the way each language does, and can be read back', () => {
	expect(formatWeight(82.5, 'en')).toBe('82.5');
	expect(formatWeight(82.5, 'pt')).toBe('82,5');
	expect(formatWeight(1.25, 'pt')).toBe('1,25');
	expect(formatWeight(1000, 'en')).toBe('1000');
	expect(formatWeight(1000, 'pt')).toBe('1000');
	for (const value of [0, 0.5, 82.5, 1.25, 9999]) {
		for (const language of ['en', 'pt'] as const) {
			expect(parseWeight(formatWeight(value, language))).toBe(value);
		}
	}
	expect(formatTime(90)).toBe('1:30');
	expect(formatTime(5)).toBe('0:05');
	expect(formatTime(3600)).toBe('60:00');
});
