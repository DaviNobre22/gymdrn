import { expect, test } from 'vitest';
import list from '../exercises/data/list.json';
import type { Exercise } from '../exercises/types';
import { HEVY_NAMES, matchExercises } from './match';

const library = list.map((exercise) => ({ ...exercise, custom: false })) as Exercise[];

const custom = (id: string, name: string, kind: Exercise['kind'] = 'weight'): Exercise => ({
	id,
	en: name,
	pt: name,
	kind,
	equipment: null,
	primary: [],
	secondary: [],
	custom: true,
});

const match = (name: string, exercises = library, kind: Exercise['kind'] = 'weight') =>
	matchExercises([{ name, kind, sets: 1 }], exercises).get(name);

test('matches the same words in another order', () => {
	expect(match('Deadlift (Barbell)')).toBe('Barbell_Deadlift');
	expect(match('cable crunch')).toBe('Cable_Crunch');
	expect(match('Hanging Leg Raise', library, 'reps')).toBe('Hanging_Leg_Raise');
});

test('matches the names Hevy gives to exercises the library calls something else', () => {
	expect(match('Bench Press (Barbell)')).toBe('Barbell_Bench_Press_-_Medium_Grip');
	expect(match('Leg Extension (Machine)')).toBe('Leg_Extensions');
	expect(match('Lateral Raise (Dumbbell)')).toBe('Side_Lateral_Raise');
	expect(match('Triceps Rope Pushdown')).toBe('Triceps_Pushdown_-_Rope_Attachment');
});

test('every name in the table leads to a library exercise', () => {
	const ids = new Set(library.map((exercise) => exercise.id));
	const lost = Object.entries(HEVY_NAMES).filter(([, id]) => !ids.has(id));
	expect(lost).toEqual([]);
	expect(Object.keys(HEVY_NAMES)).toHaveLength(52);
	for (const [name, id] of Object.entries(HEVY_NAMES)) {
		const kind = library.find((exercise) => exercise.id === id)?.kind;
		expect(match(name, library, kind), name).toBe(id);
	}
});

test('never guesses', () => {
	for (const name of [
		'Lat Pulldown (Cable)',
		'Romanian Deadlift (Dumbbell)',
		'Hip Thrust (Machine)',
		'Seated Row (Machine)',
		'Pendulum Squat (Machine)',
		'Exercise nobody has',
	]) {
		expect(match(name), name).toBeUndefined();
	}
});

test('does not match an exercise measured in another way', () => {
	expect(match('Hanging Leg Raise', library, 'weight')).toBeUndefined();
	expect(match('Plank', library, 'time')).toBe('Plank');
	expect(match('Plank', library, 'reps')).toBeUndefined();
});

test("prefers the person's own exercise with that name", () => {
	const mine = [...library, custom('mine', 'Deadlift (barbell)')];
	expect(match('Deadlift (Barbell)', mine)).toBe('mine');
});

test('does not choose between two own exercises with the same name', () => {
	const twice = [custom('one', 'Sled'), custom('two', 'Sled')];
	expect(match('Sled', twice)).toBeUndefined();
});

test('a name made of symbols or another alphabet is not the same as every other', () => {
	expect(match('приседания', [custom('other', 'жим лёжа')])).toBeUndefined();
});

test('keeps the marks that make another word in other alphabets', () => {
	expect(match('काल', [custom('other', 'कील')])).toBeUndefined();
	expect(match('バー', [custom('other', 'ハー')])).toBeUndefined();
	expect(match('Elevação (Pélvica)', [custom('same', 'pelvica elevacao')])).toBe('same');
});

test('names made only of emoji are never the same', () => {
	expect(match('🏋️', [custom('other', '❤️')])).toBeUndefined();
	expect(match('🏋️', [custom('other', '🏋️')])).toBeUndefined();
	expect(match('Sled ❤️', [custom('same', 'sled')])).toBe('same');
});
