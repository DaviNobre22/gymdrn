import { expect, test } from 'vitest';
import { fiveYears } from './five-years';

const DAY = 86_400_000;
const end = Date.UTC(2026, 11, 27, 18);
const data = () => [...fiveYears({ end, seed: 1 })];

test('is repeatable, and another seed gives other data', () => {
	expect(data()).toEqual(data());
	const ids = new Set(data().map(({ workout }) => workout.id));
	for (const { workout } of fiveYears({ end, seed: 2 })) expect(ids.has(workout.id)).toBe(false);
});

test('has 4 workouts a week for 5 years, 25 sets each', () => {
	const all = data();
	expect(all).toHaveLength(4 * 52 * 5);
	for (const { sets } of all) expect(sets).toHaveLength(25);

	const perWeek = new Map<number, number>();
	for (const { workout } of all) {
		const week = Math.floor((end - workout.finishedAt) / (7 * DAY));
		perWeek.set(week, (perWeek.get(week) ?? 0) + 1);
	}
	expect(perWeek.size).toBe(52 * 5);
	expect(new Set(perWeek.values())).toEqual(new Set([4]));
});

test('is oldest first, all in the past, and never two workouts at once', () => {
	let previous = 0;
	for (const { workout } of data()) {
		expect(workout.startedAt).toBeGreaterThan(previous);
		expect(workout.finishedAt).toBeGreaterThan(workout.startedAt);
		expect(workout.finishedAt - workout.startedAt).toBeLessThan(3 * 3_600_000);
		previous = workout.finishedAt;
	}
	expect(previous).toBeLessThanOrEqual(end);
});

test('every id is unique and shaped like the ones made on the phone', () => {
	const ids = data().flatMap(({ workout, sets }) => [workout.id, ...sets.map((set) => set.id)]);
	expect(new Set(ids).size).toBe(ids.length);
	for (const id of ids) {
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
			expect.fail(`not a UUID: ${id}`);
		}
	}
	expect(ids.length).toBe(1040 * 26);
});

test('sets are done, belong to the workout, and cover the three types', () => {
	const kinds = new Set<string>();
	const exercises = new Set<string>();
	for (const { workout, sets } of data()) {
		expect(new Set(sets.map((set) => set.exerciseId))).toEqual(new Set(workout.exerciseIds));
		expect(new Set(workout.exerciseIds).size).toBe(workout.exerciseIds.length);
		const orders = new Map<string, number>();
		for (const set of sets) {
			kinds.add(set.kind);
			exercises.add(set.exerciseId);
			const order = orders.get(set.exerciseId) ?? 0;
			const valid =
				set.workoutId === workout.id &&
				set.order === order &&
				set.doneAt !== null &&
				set.doneAt >= workout.startedAt &&
				set.doneAt <= workout.finishedAt &&
				(set.weight !== null) === (set.kind === 'weight') &&
				(set.reps !== null) === (set.kind !== 'time') &&
				(set.seconds !== null) === (set.kind === 'time');
			if (!valid) expect.fail(`bad set: ${JSON.stringify(set)}`);
			orders.set(set.exerciseId, order + 1);
		}
	}
	expect(kinds).toEqual(new Set(['weight', 'reps', 'time']));
	// A real history repeats a few dozen exercises.
	expect(exercises.size).toBeGreaterThanOrEqual(20);
	expect(exercises.size).toBeLessThanOrEqual(60);
});

test('the data stays the same, so that speed numbers can be compared over time', async () => {
	const bytes = new TextEncoder().encode(JSON.stringify(data()));
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hex = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
	expect(hex).toBe('537f992f568c933c3ea0377d143db208d021b9f2cc23ea0cfa4bc85069359cba');
});
