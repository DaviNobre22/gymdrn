import { expect, test } from 'vitest';
import type { WorkoutSet } from '#lib/db/types.ts';
import { filterByRange, type Point, progressOf } from './progress.ts';

let count = 0;
const set = (more: Partial<WorkoutSet>): WorkoutSet => ({
	id: `set-${++count}`,
	workoutId: 'a',
	exerciseId: 'bench',
	order: 0,
	kind: 'weight',
	weight: null,
	reps: null,
	seconds: null,
	doneAt: 1000 + count,
	updatedAt: 1,
	deletedAt: null,
	...more,
});
const lift = (weight: number, reps: number, more: Partial<WorkoutSet> = {}) =>
	set({ weight, reps, ...more });
const reps = (value: number, more: Partial<WorkoutSet> = {}) =>
	set({ kind: 'reps', reps: value, ...more });
const time = (value: number, more: Partial<WorkoutSet> = {}) =>
	set({ kind: 'time', seconds: value, ...more });
const record = (sets: WorkoutSet[], name: string, kind = sets[0]?.kind ?? 'weight') =>
	progressOf(sets, kind)?.records.find((item) => item.name === name);

test('nothing done, or nothing with its numbers, is no progress', () => {
	expect(progressOf([], 'weight')).toBeNull();
	expect(progressOf([set({ weight: 80 }), set({ reps: 8 })], 'weight')).toBeNull();
	expect(progressOf([set({ kind: 'time' })], 'time')).toBeNull();
});

test('the heaviest weight, then the most reps, then the first one done', () => {
	const best = lift(100, 5);
	expect(record([lift(90, 12), lift(100, 3), best, lift(100, 5)], 'weight')).toEqual({
		name: 'weight',
		value: 100,
		set: best,
	});
});

test('the one-rep max is estimated from 1 to 12 reps, and one rep is itself', () => {
	expect(record([lift(100, 1)], 'oneRepMax')?.value).toBe(100);
	expect(record([lift(100, 6)], 'oneRepMax')?.value).toBeCloseTo(120);
	const better = lift(90, 12);
	expect(record([lift(100, 6), better, lift(80, 13), lift(70, 40)], 'oneRepMax')).toMatchObject({
		value: expect.closeTo(126),
		set: { id: better.id },
	});
	expect(record([lift(80, 13)], 'oneRepMax')).toBeUndefined();
	const first = lift(100, 6);
	expect(record([first, lift(100, 6)], 'oneRepMax')?.set.id).toBe(first.id);
});

test('a set with 0 kg is a record of weight but not of one-rep max', () => {
	const sets = [lift(0, 8), lift(0, 10)];
	expect(record(sets, 'weight')).toMatchObject({ value: 0, set: { reps: 10 } });
	expect(record(sets, 'oneRepMax')).toBeUndefined();
});

test('reps only and time each have one record', () => {
	const most = reps(15);
	expect(progressOf([reps(12), most, reps(15)], 'reps')).toMatchObject({
		kind: 'reps',
		records: [{ name: 'reps', value: 15, set: { id: most.id } }],
	});
	const longest = time(95);
	expect(progressOf([time(60), longest, time(95)], 'time')).toMatchObject({
		kind: 'time',
		records: [{ name: 'time', value: 95, set: { id: longest.id } }],
	});
});

test('one point per workout, its best set, oldest first', () => {
	const sets = [
		lift(80, 8, { workoutId: 'new', doneAt: 5000 }),
		lift(85, 6, { workoutId: 'new', doneAt: 5100 }),
		lift(85, 5, { workoutId: 'new', doneAt: 5200 }),
		lift(90, 2, { workoutId: 'old', doneAt: 100 }),
		lift(70, 8, { workoutId: 'old', doneAt: 200 }),
	];
	const points = progressOf(sets, 'weight')?.points;
	expect(points?.map(({ workoutId, at, value }) => [workoutId, at, value])).toEqual([
		['old', 100, 90],
		['new', 5100, 85],
	]);
	expect(points?.[1]?.set.reps).toBe(6);
});

test('gives the same whatever the order, and leaves its input alone', () => {
	const sets = [lift(80, 8), lift(100, 5), lift(100, 5), lift(90, 12), lift(60, 5)].map(
		(item, index) => ({ ...item, workoutId: `w${index % 2}` }),
	);
	const reversed = [...sets].reverse();
	const copy = structuredClone(reversed);
	expect(progressOf(reversed, 'weight')).toEqual(progressOf(sets, 'weight'));
	expect(reversed).toEqual(copy);
});

test('after a change of type, only sets of one type count', () => {
	const sets = [time(60), time(50), reps(10), reps(12)];
	expect(progressOf(sets, 'time')).toMatchObject({ kind: 'time', records: [{ value: 60 }] });
	// None of the new type yet: the type of the newest set.
	expect(progressOf(sets, 'weight')).toMatchObject({ kind: 'reps', records: [{ value: 12 }] });
	expect(progressOf([...sets].reverse(), 'weight')?.kind).toBe('reps');
});

test('oneRepMaxPoints keeps the best 1-12 rep estimate per workout, oldest first', () => {
	const bestOld = lift(90, 10, { workoutId: 'old', doneAt: 100 }); // 120
	const heavyHighReps = lift(80, 15, { workoutId: 'mid', doneAt: 200 }); // ignored (> 12 reps)
	const bestNew = lift(100, 1, { workoutId: 'new', doneAt: 500 }); // 100
	const tieFirst = lift(90, 5, { workoutId: 'tie', doneAt: 300 }); // 105
	const tieSecond = lift(90, 5, { workoutId: 'tie', doneAt: 350 }); // 105
	const sets = [
		lift(100, 2, { workoutId: 'old', doneAt: 150 }), // 106.67
		bestOld,
		heavyHighReps,
		tieSecond,
		tieFirst,
		bestNew,
		lift(80, 13, { workoutId: 'new', doneAt: 450 }), // ignored (> 12 reps)
		lift(0, 8, { workoutId: 'zero', doneAt: 600 }), // ignored (0 kg)
	];
	const result = progressOf(sets, 'weight');
	expect(
		result?.oneRepMaxPoints.map(({ workoutId, at, value, set: chosen }) => ({
			workoutId,
			at,
			value,
			id: chosen.id,
		})),
	).toEqual([
		{ workoutId: 'old', at: 100, value: expect.closeTo(120), id: bestOld.id },
		{ workoutId: 'tie', at: 300, value: expect.closeTo(105), id: tieFirst.id },
		{ workoutId: 'new', at: 500, value: 100, id: bestNew.id },
	]);
	// Non-weight exercises have no oneRepMaxPoints.
	expect(progressOf([reps(10)], 'reps')?.oneRepMaxPoints).toEqual([]);
	expect(progressOf([time(60)], 'time')?.oneRepMaxPoints).toEqual([]);
	// Weight exercise with only >12 rep sets has empty oneRepMaxPoints.
	expect(progressOf([lift(60, 15)], 'weight')?.oneRepMaxPoints).toEqual([]);
});

test('filterByRange keeps points within 90 days, 365 days, or all', () => {
	const DAY = 86_400_000;
	const now = Date.UTC(2026, 11, 27, 12, 0, 0);
	const pointAt = (id: string, at: number): Point => ({
		workoutId: id,
		at,
		value: 100,
		set: lift(100, 5, { workoutId: id, doneAt: at }),
	});
	const points = [
		pointAt('d366', now - 366 * DAY),
		pointAt('d365', now - 365 * DAY),
		pointAt('d91', now - 91 * DAY),
		pointAt('d90', now - 90 * DAY),
		pointAt('today', now),
	];

	expect(filterByRange(points, '3m', now).map((p) => p.workoutId)).toEqual(['d90', 'today']);
	expect(filterByRange(points, '1y', now).map((p) => p.workoutId)).toEqual([
		'd365',
		'd91',
		'd90',
		'today',
	]);
	const all = filterByRange(points, 'all', now);
	expect(all.map((p) => p.workoutId)).toEqual(['d366', 'd365', 'd91', 'd90', 'today']);
	expect(all).not.toBe(points);
	expect(filterByRange([], '3m', now)).toEqual([]);
});
