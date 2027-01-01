// The day both Today and Nutrition show. In the design preview it lives in memory and starts from
// made-up data; the real one reads and writes the phone's database.
import type { Language } from '#lib/i18n/language.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { messageTimer } from '#lib/ui/message.ts';
import { type Food, type Meal, total } from './day.ts';
import { sampleDay, sampleWeights } from './sample.ts';

let language: Language | null = null;
let meals = $state.raw<Meal[]>([]);
let weights = $state.raw<number[]>(sampleWeights);
let weighedToday = false;
let news = $state.raw<{ text: string; undo: () => void } | null>(null);

const timer = messageTimer(() => {
	news = null;
});

function dismiss(): void {
	timer.stop();
	news = null;
}

function say(text: string, back: () => void): void {
	news = {
		text,
		undo: () => {
			back();
			dismiss();
		},
	};
	timer.start();
}

/** Changes the day at once and keeps the way back in the message. */
function change(text: string, update: (before: Meal[]) => Meal[]): void {
	const before = meals;
	meals = update(before);
	say(text, () => {
		meals = before;
	});
}

const edit = (id: string, patch: Partial<Meal>) => (all: Meal[]) =>
	all.map((meal) => (meal.id === id ? { ...meal, ...patch } : meal));

export const day = {
	get meals() {
		return meals;
	},
	get weights() {
		return weights;
	},
	get news() {
		return news;
	},
	get next(): Meal | null {
		return meals.find((meal) => !meal.eaten) ?? null;
	},
	dismiss,
	use(next: Language): void {
		if (language === next) return;
		language = next;
		meals = sampleDay(next);
	},
	eat(meal: Meal, t: NutritionMessages): void {
		change(t.eatenNews(meal.name), edit(meal.id, { eaten: true }));
	},
	/** No `id` is food outside the diet. */
	saveMeal(id: string | null, foods: Food[], eaten: boolean, t: NutritionMessages): void {
		if (id === null) {
			const extra = { id: crypto.randomUUID(), name: t.extraName, foods, eaten: true };
			change(t.savedNews, (all) => [...all, extra]);
			return;
		}
		const meal = meals.find((other) => other.id === id);
		if (!meal) return;
		const patch: Partial<Meal> = { foods, eaten };
		if (foods !== meal.foods) patch.agent = undefined;
		change(eaten && !meal.eaten ? t.eatenNews(meal.name) : t.savedNews, edit(id, patch));
	},
	undoAgent(id: string, t: NutritionMessages): void {
		const before = meals.find((meal) => meal.id === id)?.agent?.before;
		if (before) change(t.undoneNews, edit(id, { foods: before, agent: undefined }));
	},
	saveWeight(kg: number, t: NutritionMessages): void {
		const before = weights;
		const wasWeighed = weighedToday;
		weights = [...(weighedToday ? weights.slice(0, -1) : weights.slice(1)), kg];
		weighedToday = true;
		say(t.weightNews, () => {
			weights = before;
			weighedToday = wasWeighed;
		});
	},
};

export function kcalText(t: NutritionMessages, lang: Language) {
	const whole = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
	return (foods: readonly Food[]): string => {
		const sum = total(foods);
		return `${whole.format(sum.kcal)} ${t.kcal} · ${whole.format(sum.protein)} ${t.protein}`;
	};
}
