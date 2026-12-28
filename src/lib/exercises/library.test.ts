import { expect, test, vi } from 'vitest';
import { fiveYears } from '#lib/db/five-years.ts';
import instructionsEn from './data/instructions.en.json';
import instructionsPt from './data/instructions.pt.json';
import data from './data/list.json';
import { fromCustom, loadInstructions } from './library';
import { EQUIPMENT, type Exercise, MUSCLES } from './types';

const list = data as Omit<Exercise, 'custom'>[];
const en = instructionsEn as Record<string, string[]>;
const pt = instructionsPt as Record<string, string[]>;
const byId = new Map(list.map((exercise) => [exercise.id, exercise]));

test('all 897 exercises have a name in both languages, never the same as another', () => {
	expect(list).toHaveLength(897);
	expect(byId.size).toBe(897);
	for (const language of ['en', 'pt'] as const) {
		const names = list.map((exercise) => exercise[language]);
		expect(names.filter((name) => !name || name !== name.trim())).toEqual([]);
		expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
	}
});

test('every exercise has a known type, equipment and muscles', () => {
	for (const { id, kind, equipment, primary, secondary } of list) {
		expect(['weight', 'reps', 'time'], id).toContain(kind);
		expect(EQUIPMENT, id).toContain(equipment);
		expect(primary.length, id).toBeGreaterThan(0);
		for (const muscle of [...primary, ...secondary]) expect(MUSCLES, id).toContain(muscle);
	}
	expect(new Set(list.map((e) => e.equipment)).size).toBe(EQUIPMENT.length);
	expect(new Set(list.flatMap((e) => e.primary)).size).toBe(MUSCLES.length);
});

test('no muscle is both main and secondary', () => {
	const repeated = list.filter(({ primary, secondary }) =>
		primary.some((muscle) => secondary.includes(muscle)),
	);
	expect(repeated.map(({ id }) => id)).toEqual([]);
});

test('Olympic lifts have the right name in Portuguese', () => {
	// Snatch is "arranco"; clean and jerk is "arremesso". The source mixes them up.
	const wrong = list.filter(
		({ en, pt }) =>
			(/snatch/i.test(en) && /arremesso/i.test(pt)) ||
			(/\b(clean|jerk)\b/i.test(en) && /arranco/i.test(pt)),
	);
	expect(wrong.map(({ en, pt }) => `${en}: ${pt}`)).toEqual([]);
});

test('well-known exercises are measured the way people log them', () => {
	const kinds = {
		'Barbell_Bench_Press_-_Medium_Grip': 'weight',
		Barbell_Squat: 'weight',
		Pullups: 'reps',
		Pushups: 'reps',
		Ring_Dips: 'reps',
		Muscle_Up: 'reps',
		Weighted_Pull_Ups: 'weight',
		Plank: 'time',
		Running_Treadmill: 'time',
		Hamstring_Stretch: 'time',
	};
	for (const [id, kind] of Object.entries(kinds)) expect(byId.get(id)?.kind, id).toBe(kind);
	// The test data must describe the same exercises the same way.
	const [first] = fiveYears({ end: 0, seed: 1 });
	for (const set of first?.sets ?? []) expect(byId.get(set.exerciseId)?.kind).toBe(set.kind);
});

test('instructions belong to exercises, have no empty steps, and fill every gap in Portuguese', () => {
	const missing = (texts: object) => list.filter(({ id }) => !(id in texts)).map(({ id }) => id);
	expect(missing(en)).toEqual(['Iron_Cross', 'Side_Jackknife']);
	expect(missing(pt)).toEqual(['Iron_Cross', 'Side_Jackknife']);
	for (const texts of [en, pt]) {
		for (const [id, steps] of Object.entries(texts)) {
			expect(byId.has(id), id).toBe(true);
			expect(steps.length, id).toBeGreaterThan(0);
			for (const step of steps) {
				expect(step, id).toBe(step.trim());
				expect(step, id).not.toMatch(/\p{Cc}/u);
			}
			expect(steps, id).not.toContain('');
		}
	}
	expect(Object.keys(pt).filter((id) => pt[id]?.join() === en[id]?.join())).toEqual([]);
});

test('missing Portuguese instructions fall back to English', async () => {
	const texts = { en: { a: ['Lift.'], b: ['Hold.'] }, pt: { a: ['Levante.'] } };
	const read = vi.fn(async (language: 'en' | 'pt') => texts[language] as Record<string, string[]>);
	expect(await loadInstructions('a', 'pt', read)).toEqual({ steps: ['Levante.'], language: 'pt' });
	expect(read.mock.calls).toEqual([['pt']]);
	expect(await loadInstructions('b', 'pt', read)).toEqual({ steps: ['Hold.'], language: 'en' });
	expect(await loadInstructions('a', 'en', read)).toEqual({ steps: ['Lift.'], language: 'en' });
	expect(await loadInstructions('c', 'pt', read)).toBeNull();
	expect(await loadInstructions('constructor', 'en', read)).toBeNull();
});

test('a custom exercise is shown like the others', () => {
	const custom = {
		id: 'x',
		name: 'Sled push',
		kind: 'time',
		equipment: 'other',
		primaryMuscles: ['quadriceps'],
		secondaryMuscles: ['glutes', 'from a newer version'],
		notes: '',
		updatedAt: 1,
		deletedAt: null,
	} as const;
	const shown = {
		id: 'x',
		en: 'Sled push',
		pt: 'Sled push',
		kind: 'time',
		equipment: 'other',
		primary: ['quadriceps'],
		secondary: ['glutes'],
		custom: true,
	};
	const record = {
		...custom,
		primaryMuscles: [...custom.primaryMuscles],
		secondaryMuscles: [...custom.secondaryMuscles],
	};
	expect(fromCustom(record)).toEqual(shown);
	expect(fromCustom({ ...record, equipment: 'unknown' }).equipment).toBeNull();
});
