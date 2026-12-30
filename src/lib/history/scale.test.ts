import { expect, test } from 'vitest';
import type { Kind } from '#lib/db/types.ts';
import { axis } from './scale.ts';

test.each<[Kind, number[], number[]]>([
	['weight', [60, 100], [60, 80, 100]],
	['weight', [81, 86], [80, 82, 84, 86]],
	['weight', [82.5, 87.5], [82, 84, 86, 88]],
	['weight', [80, 80], [79, 80, 81]],
	['weight', [0, 0], [0, 1]],
	['reps', [5, 14], [5, 10, 15]],
	['reps', [12], [11, 12, 13]],
	['time', [45, 120], [30, 60, 90, 120]],
	['time', [60, 95], [60, 75, 90, 105]],
	['time', [90], [89, 90, 91]],
	['weight', [], []],
])('the axis of %s %j is %j', (kind, values, expected) => {
	expect(axis(values, kind)).toEqual(expected);
});

/** 2 to 4 marks from zero up, holding both values, at even steps that are round numbers. */
function isGood(marks: number[], [low = 0, high = 0]: number[]): boolean {
	const [first = Number.NaN, second = Number.NaN] = marks;
	const last = marks.at(-1) ?? Number.NaN;
	const step = second - first;
	return (
		marks.length >= 2 &&
		marks.length <= 4 &&
		first >= 0 &&
		first <= low &&
		last >= high &&
		step > 0 &&
		marks.every((mark, index) => Math.abs(mark - first - index * step) < 1e-6) &&
		Math.abs(first / step - Math.round(first / step)) < 1e-6
	);
}

test('any axis is short, even, round and holds every value', () => {
	for (const kind of ['weight', 'reps', 'time'] as const) {
		for (let low = 0; low < 400; low += 7) {
			for (const span of [0, 0.25, 1, 3, 9, 26, 60, 140, 700, 9000]) {
				const values = kind === 'weight' ? [low, low + span] : [low, low + Math.ceil(span)];
				const marks = axis(values, kind);
				if (!isGood(marks, values)) expect.fail(`${kind} ${values}: ${marks}`);
			}
		}
	}
	expect(axis([1], 'reps').length).toBeGreaterThan(1);
});
