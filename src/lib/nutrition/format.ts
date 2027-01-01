import type { Language } from '#lib/i18n/language.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { type Food, total } from './food.ts';

export function foodFormat(t: NutritionMessages, language: Language) {
	const whole = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
	const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 2, useGrouping: false });
	return {
		whole: (value: number) => whole.format(value),
		/** As it goes in a field. */
		typed: (value: number) => decimal.format(value),
		amount({ amount, unit }: Food): string {
			if (amount === null) return '';
			return unit ? `${decimal.format(amount)} ${unit}` : `× ${decimal.format(amount)}`;
		},
		numbers(foods: readonly Food[]): string {
			const sum = total(foods);
			return `${whole.format(sum.kcal)} ${t.kcal} · ${whole.format(sum.protein)} ${t.protein}`;
		},
	};
}
