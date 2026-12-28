import { expect, test } from 'vitest';
import { formatDate, formatDuration, formatSet, formatValue } from './format.ts';

const MINUTE = 60_000;
const numbers = { weight: null, reps: null, seconds: null };
const plain = (text: string) => text.replaceAll('\u202f', ' ').replaceAll('\u00a0', ' ');

test('dates have the year and follow the language', () => {
	const noon = new Date(2026, 11, 12, 12).getTime();
	expect(plain(formatDate(noon, 'en'))).toBe('Dec 12, 2026');
	expect(plain(formatDate(noon, 'pt'))).toBe('12 de dez. de 2026');
});

test('durations are hours and minutes, never nothing', () => {
	expect(plain(formatDuration(65 * MINUTE))).toBe('1 h 5 min');
	expect(plain(formatDuration(45 * MINUTE + 20_000))).toBe('45 min');
	expect(plain(formatDuration(60 * MINUTE))).toBe('1 h');
	expect(plain(formatDuration(59 * MINUTE + 59_000))).toMatch(/^(59 min|1 h)$/);
	expect(plain(formatDuration(5000))).toBe('1 min');
	expect(plain(formatDuration(-5000))).toBe('1 min');
});

test('values have their unit and never break before it', () => {
	expect(formatValue(82.5, 'weight', 'en')).toBe('82.5\u00a0kg');
	expect(formatValue(82.5, 'weight', 'pt')).toBe('82,5\u00a0kg');
	expect(formatValue(0.1 + 0.2, 'weight', 'en')).toBe('0.3\u00a0kg');
	expect(formatValue(1000.25, 'weight', 'pt')).toBe('1000,25\u00a0kg');
	expect(formatValue(12, 'reps', 'pt')).toBe('12\u00a0reps');
	expect(formatValue(90, 'time', 'en')).toBe('1:30');
});

test('a set reads as its type', () => {
	expect(formatSet({ ...numbers, kind: 'weight', weight: 82.5, reps: 8 }, 'pt')).toBe(
		'82,5\u00a0kg\u00a0×\u00a08',
	);
	expect(formatSet({ ...numbers, kind: 'reps', reps: 12 }, 'en')).toBe('12\u00a0reps');
	expect(formatSet({ ...numbers, kind: 'reps', reps: 1 }, 'en')).toBe('1\u00a0rep');
	expect(formatSet({ ...numbers, kind: 'time', seconds: 90 }, 'en')).toBe('1:30');
});
