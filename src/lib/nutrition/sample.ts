// Made-up data for the preview of the diet screen. Goes away when the diet is saved on the phone.
import type { Language } from '#lib/i18n/language.ts';
import type { DietMeal } from './food.ts';

type Row = [en: string, pt: string, amount: number | null, unit: [string, string], number, number];

const g: [string, string] = ['g', 'g'];
const MEALS: [en: string, pt: string, rows: Row[]][] = [
	[
		'Breakfast',
		'Café da manhã',
		[
			['Eggs', 'Ovos', 3, ['', ''], 215, 19],
			['Wholegrain bread', 'Pão integral', 2, ['slices', 'fatias'], 160, 8],
			['Banana', 'Banana', 1, ['', ''], 105, 1],
			['Coffee with milk', 'Café com leite', null, ['', ''], 60, 3],
		],
	],
	[
		'Lunch',
		'Almoço',
		[
			['Chicken breast', 'Peito de frango', 150, g, 248, 46],
			['Rice', 'Arroz', 150, g, 195, 4],
			['Beans', 'Feijão', 100, g, 127, 9],
			['Salad with olive oil', 'Salada com azeite', null, ['', ''], 90, 1],
		],
	],
	[
		'Dinner',
		'Jantar',
		[
			['Lean beef', 'Patinho', 150, g, 310, 39],
			['Potatoes', 'Batata', 200, g, 174, 4],
			['Vegetables', 'Legumes', null, ['', ''], 86, 4],
		],
	],
];

export function sampleDiet(language: Language): { name: string; meals: DietMeal[] } {
	const at = language === 'pt' ? 1 : 0;
	return {
		name: language === 'pt' ? 'Definição' : 'Summer cut',
		meals: MEALS.map(([en, pt, rows]) => ({
			id: en,
			name: at ? pt : en,
			foods: rows.map(([enName, ptName, amount, unit, kcal, protein]) => ({
				id: enName,
				name: at ? ptName : enName,
				amount,
				unit: unit[at],
				kcal,
				protein,
			})),
		})),
	};
}
