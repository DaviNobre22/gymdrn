import { expect, test } from 'vitest';
import type { Exercise } from '../exercises/types';
import { closestFirst, type FoundExercise, reviewRows, toMatches } from './review';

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

const found = (name: string, more: Partial<FoundExercise> = {}): FoundExercise => ({
	...{ name, kind: 'weight', sets: 3, ownId: `hevy-${name}` },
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
		{ name: 'Sled', kind: 'weight', sets: 3, exercise: null, suggestion: null, own: null },
		{
			...{ name: 'Leg Press', kind: 'weight', sets: 2 },
			...{ exercise: press, suggestion: press, own: null },
		},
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

test('"keep as my own" is the own exercise this name already has', () => {
	const own = exercise('hevy-Leg Press', 'My press', { custom: true });
	const pick = new Map([['Leg Press', null]]);
	for (const remembered of [none, new Map([['Leg Press', own.id]])]) {
		const rows = reviewRows([found('Leg Press')], remembered, pick, [...all, own]);
		expect(rows[0]).toMatchObject({ exercise: own, own });
		expect(toMatches(rows)).toEqual(new Map([['Leg Press', own.id]]));
	}
	expect(ids([found('Leg Press')], none, none, [...all, own])).toEqual([
		['Leg_Press', 'Leg_Press'],
	]);
});

test('an own exercise is used again when a later file measures it another way', () => {
	const own = exercise('hevy-Leg Press', 'Leg Press', { custom: true, kind: 'reps' });
	const list = [...all, own];
	const remembered = new Map([['Leg Press', own.id]]);
	expect(ids([found('Leg Press')], remembered, none, list)).toEqual([[own.id, own.id]]);
	const sled = exercise('hevy-Sled', 'Sled', { custom: true, kind: 'reps' });
	expect(ids([found('Sled')], none, none, [...all, sled])).toEqual([[sled.id, null]]);
});

test('the search starts with the closest names, in either language', () => {
	const wide = exercise('wide', 'Wide-Grip Lat Pulldown', { pt: 'Puxada Aberta' });
	const pulldown = exercise('pulldown', 'Lat Pulldowns', { pt: 'Puxada' });
	const cable = exercise('cable', 'Cable Crunch', { pt: 'Abdominal no Cabo' });
	const abs = exercise('abs', 'Ab Roller', { pt: 'Abdominal com Roda' });
	const list = [abs, cable, wide, pulldown];
	const order = (name: string) => closestFirst(name, list).map(({ id }) => id);
	// Only what is outside the brackets makes a name close: a cable alone doesn't. The rest keeps its order.
	expect(order('Lat Pulldown (Cable)')).toEqual(['pulldown', 'wide', 'abs', 'cable']);
	expect(order('Puxada (Cabo)')).toEqual(['pulldown', 'wide', 'abs', 'cable']);
	expect(order('Sled (Machine)')).toEqual(['abs', 'cable', 'wide', 'pulldown']);
	// Among equally close ones, what is in the brackets decides.
	expect(order('Crunch (Cable)')).toEqual(['cable', 'abs', 'wide', 'pulldown']);
	expect(closestFirst('Lat Pulldown', list)).toHaveLength(list.length);
});
