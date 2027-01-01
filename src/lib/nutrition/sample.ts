// Made-up data for the design preview. Goes away when the diet is read from the phone's database.
import type { Language } from '#lib/i18n/language.ts';
import type { Food, Meal } from './day.ts';

type Row = [en: string, pt: string, kcal: number, protein: number];

const MEALS: { en: string; pt: string; eaten: boolean; rows: Row[]; before?: Row[] }[] = [
	{
		en: 'Breakfast',
		pt: 'Café da manhã',
		eaten: true,
		rows: [
			['3 eggs', '3 ovos', 215, 19],
			['2 slices of wholegrain bread', '2 fatias de pão integral', 160, 8],
			['1 banana', '1 banana', 105, 1],
			['Coffee with milk', 'Café com leite', 60, 3],
		],
	},
	{
		en: 'Lunch',
		pt: 'Almoço',
		eaten: false,
		rows: [
			['150 g chicken breast', '150 g de peito de frango', 248, 46],
			['150 g rice', '150 g de arroz', 195, 4],
			['100 g beans', '100 g de feijão', 127, 9],
			['Salad with olive oil', 'Salada com azeite', 90, 1],
		],
	},
	{
		en: 'Snack',
		pt: 'Lanche',
		eaten: false,
		rows: [
			['170 g Greek yogurt', '170 g de iogurte grego', 160, 15],
			['40 g oats', '40 g de aveia', 150, 5],
			['1 scoop of whey', '1 dose de whey', 120, 24],
		],
	},
	{
		en: 'Dinner',
		pt: 'Jantar',
		eaten: false,
		rows: [
			['150 g lean beef', '150 g de patinho', 310, 39],
			['200 g potatoes', '200 g de batata', 174, 4],
			['Vegetables', 'Legumes', 86, 4],
		],
		before: [
			['180 g salmon', '180 g de salmão', 370, 40],
			['150 g rice', '150 g de arroz', 195, 4],
		],
	},
];

const foods = (rows: Row[], pt: boolean): Food[] =>
	rows.map(([en, ptName, kcal, protein], i) => ({
		id: `${en}-${i}`,
		name: pt ? ptName : en,
		kcal,
		protein,
	}));

export function sampleDay(language: Language): Meal[] {
	const pt = language === 'pt';
	return MEALS.map((meal) => ({
		id: meal.en,
		name: pt ? meal.pt : meal.en,
		eaten: meal.eaten,
		foods: foods(meal.rows, pt),
		agent: meal.before && { name: 'Claude', before: foods(meal.before, pt) },
	}));
}

export const sampleTarget = { kcal: 2200, protein: 180 };
export const sampleGoal = 78;
export const sampleName = (language: Language) => (language === 'pt' ? 'Definição' : 'Summer cut');

/** One reading a day, 5 weeks. */
export const sampleWeights = [
	81.4, 81.9, 81.1, 81.6, 80.9, 81.5, 81.2, 80.7, 81.3, 80.8, 80.4, 81.0, 80.5, 80.9, 80.2, 80.6,
	79.9, 80.4, 80.3, 79.8, 80.2, 79.6, 80.1, 79.7, 79.3, 79.9, 79.5, 79.8, 79.2, 79.6, 79.0, 79.4,
	78.9, 79.3, 78.8,
];
