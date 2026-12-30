import { expect, test } from 'vitest';
import type { Language } from '#lib/i18n/language.ts';
import { createSearch, type Filters } from './search';
import type { Exercise } from './types';

const exercise = (en: string, pt: string, more: Partial<Exercise> = {}): Exercise => ({
	id: en.replaceAll(' ', '_'),
	en,
	pt,
	kind: 'weight',
	equipment: 'barbell',
	primary: ['chest'],
	secondary: [],
	custom: false,
	...more,
});

const all = [
	exercise('Pullups', 'Barra Fixa', { equipment: 'body-only', primary: ['lats'] }),
	exercise('Band Assisted Pull-Up', 'Barra Fixa com Elástico', { primary: ['lats'] }),
	exercise('Barbell Curl', 'Rosca Direta com Barra', { primary: ['biceps'] }),
	exercise('Dumbbell Bench Press', 'Supino com Halteres', { equipment: 'dumbbell' }),
	exercise('Bench Press', 'Supino Reto', { secondary: ['triceps'] }),
	exercise('Triceps Pushdown', 'Tríceps Pulley', { equipment: 'cable', primary: ['triceps'] }),
	exercise("Farmer's Walk", 'Caminhada do Fazendeiro', { primary: ['forearms'] }),
];

const find = (query: string, language: Language = 'en', filters: Partial<Filters> = {}) =>
	createSearch(
		all,
		language,
	)({ query, muscles: null, equipment: null, ...filters }).map((e) => e.en);

test('no query lists everything in alphabetical order of the language shown', () => {
	expect(find('')).toEqual(all.map((e) => e.en).sort());
	expect(find('   ', 'pt')[0]).toBe('Pullups');
	expect(find('', 'pt').at(-1)).toBe('Triceps Pushdown');
});

test('the exercises people know come first, unless another one is named exactly', () => {
	// Someone's own exercise can be a common one too: its first place counts.
	const known = ['Dumbbell_Bench_Press', 'Triceps_Pushdown', 'Dumbbell_Bench_Press'];
	const search = createSearch(all, 'en', known);
	const names = (query: string, muscles: Filters['muscles'] = null) =>
		search({ query, muscles, equipment: null }).map((e) => e.en);
	expect(names('').slice(0, 3)).toEqual([
		'Dumbbell Bench Press',
		'Triceps Pushdown',
		'Band Assisted Pull-Up',
	]);
	expect(names('', ['chest'])).toEqual(['Dumbbell Bench Press', 'Bench Press']);
	expect(names('ben')).toEqual(['Dumbbell Bench Press', 'Bench Press']);
	expect(names('bench press')).toEqual(['Bench Press', 'Dumbbell Bench Press']);
	// Also where only the inside of a word matches, or the name in the other language.
	const pullups = createSearch(all, 'en', ['Pullups']);
	const first = (query: string) => pullups({ query, muscles: null, equipment: null })[0]?.en;
	expect(find('up')[0]).toBe('Band Assisted Pull-Up');
	expect(first('up')).toBe('Pullups');
	expect(find('barra')[0]).toBe('Band Assisted Pull-Up');
	expect(first('barra')).toBe('Pullups');
	// The person's own stays before a popular one that matches better.
	const popular = all.find((e) => e.en === 'Band Assisted Pull-Up')?.id ?? '';
	const both = createSearch(all, 'en', ['Pullups', popular]);
	const order = both({ query: 'up', muscles: null, equipment: null }).map((e) => e.en);
	expect(order.slice(0, 2)).toEqual(['Pullups', 'Band Assisted Pull-Up']);
});

test('ignores accents, capitals and punctuation', () => {
	for (const query of ['tríceps pul', 'TRICEPS PUL', 'triceps  pul ', 'trÍceps, pul']) {
		expect(find(query, 'pt')).toEqual(['Triceps Pushdown']);
	}
	for (const query of ['farmers', "farmer's", 'farmer’s walk']) {
		expect(find(query)).toEqual(["Farmer's Walk"]);
	}
});

test('finds the same exercises however a joined word is written', () => {
	for (const query of ['pullup', 'pull-up', 'pull up', 'PULL UP']) {
		expect(find(query).sort(), query).toEqual(['Band Assisted Pull-Up', 'Pullups']);
	}
});

test('does not match across words from the middle of one', () => {
	const names = ['Agachamento Entre Nós', 'Empurrar Trenó', 'Pull-Up'];
	const search = createSearch(
		names.map((name) => exercise(name, name)),
		'pt',
	);
	const found = (query: string) =>
		search({ query, muscles: null, equipment: null }).map((e) => e.pt);
	expect(found('treno')).toEqual(['Empurrar Trenó']);
	expect(found('llup')).toEqual([]);
	expect(found('pullup')).toEqual(['Pull-Up']);
	expect(found('gacha')).toEqual(['Agachamento Entre Nós']);
});

test('every word must match, in any order', () => {
	expect(find('press dumb')).toEqual(['Dumbbell Bench Press']);
	expect(find('press curl')).toEqual([]);
	expect(find('zzz')).toEqual([]);
});

test('searches both languages, the one shown first', () => {
	expect(find('supino', 'en')).toEqual(['Bench Press', 'Dumbbell Bench Press']);
	expect(find('bar', 'pt')).toEqual(['Pullups', 'Band Assisted Pull-Up', 'Barbell Curl']);
	expect(find('bar', 'en').slice(0, 1)).toEqual(['Barbell Curl']);
});

test('names that start with the query come first, then words that do, then the rest', () => {
	expect(find('bench')).toEqual(['Bench Press', 'Dumbbell Bench Press']);
	expect(find('b')).toEqual([
		'Band Assisted Pull-Up',
		'Barbell Curl',
		'Bench Press',
		'Dumbbell Bench Press',
		// Only in Portuguese: "Barra Fixa".
		'Pullups',
	]);
	expect(find('ell')).toEqual(['Barbell Curl', 'Dumbbell Bench Press']);
});

test('filters combine with each other and with the search', () => {
	expect(find('', 'en', { muscles: ['lats'] })).toEqual(['Band Assisted Pull-Up', 'Pullups']);
	expect(find('', 'en', { muscles: ['lats'], equipment: 'body-only' })).toEqual(['Pullups']);
	expect(find('bench', 'en', { equipment: 'dumbbell' })).toEqual(['Dumbbell Bench Press']);
	expect(find('bench', 'en', { muscles: ['lats'] })).toEqual([]);
	// Only the main muscles count: the bench press also works the triceps.
	expect(find('', 'en', { muscles: ['triceps', 'biceps'] })).toEqual([
		'Barbell Curl',
		'Triceps Pushdown',
	]);
	expect(find('', 'en', { muscles: ['triceps'] })).toEqual(['Triceps Pushdown']);
});
