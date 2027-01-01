// The diet and the day on screen. Everything is saved on the phone before it is shown.
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import { messageTimer } from '#lib/ui/message.ts';
import type { ToastKind } from '#lib/ui/Toast.svelte';
import { type Day, type DayMeal, type Diet, dayId, type Food, type Meal, mealsOf } from './day.ts';
import type { DietMeal } from './food.ts';
import { changeDiet, putDayMeal, read, setDietRemoved } from './store.ts';

interface News {
	text: string;
	kind: ToastKind;
	undo?: () => Promise<boolean>;
}

let status = $state<'loading' | 'failed' | 'ready'>('loading');
let diet = $state.raw<Diet | null>(null);
let day = $state.raw<Day | null>(null);
let today = $state('');
let news = $state.raw<News | null>(null);
let queue: Promise<unknown> = Promise.resolve();

const meals = $derived(mealsOf(diet, day));
const timer = messageTimer(() => {
	news = null;
});

function dismiss(): void {
	timer.stop();
	news = null;
}

function say(next: News): void {
	news = next;
	timer.start();
}

/** One at a time, so a slow read never puts back what a later change replaced. */
function inTurn(work: () => Promise<void>): Promise<boolean> {
	const result = queue.then(work).then(
		() => true,
		() => false,
	);
	queue = result;
	return result;
}

async function load(): Promise<void> {
	const ok = await inTurn(async () => {
		const id = dayId(new Date());
		const saved = await read(id);
		({ diet, day } = saved);
		today = id;
		status = 'ready';
	});
	if (!ok) status = 'failed';
}

/** Reads again when the app comes back or the day ends. */
function keepFresh(): () => void {
	void load();
	let midnight: ReturnType<typeof setTimeout>;
	const wait = () => {
		const now = new Date();
		const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
		midnight = setTimeout(() => {
			void load();
			wait();
		}, next.getTime() - now.getTime());
	};
	const onVisible = () => {
		if (document.visibilityState === 'visible') void load();
	};
	wait();
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		clearTimeout(midnight);
		document.removeEventListener('visibilitychange', onVisible);
	};
}

const put = (id: string, meal: Omit<DayMeal, 'updatedAt'>) =>
	inTurn(async () => {
		const saved = await putDayMeal(id, meal);
		if (id === today) day = saved;
	});

/** Saves a meal of the day on screen, and says so with a way back. */
async function saveMeal(
	before: Meal | null,
	next: { id: string; name: string; foods: Food[]; eaten: boolean },
	text: string,
): Promise<boolean> {
	const id = today;
	const old = day?.meals.find((meal) => meal.id === next.id);
	const extra = !before || before.extra;
	const changed = before?.changed || (!!before && next.foods !== before.foods);
	const ok = await put(id, {
		id: next.id,
		name: next.name,
		foods: next.foods,
		eatenAt: next.eaten ? (old?.eatenAt ?? Date.now()) : null,
		...(changed && { changed }),
		...(extra && { extra }),
	});
	if (!ok) return false;
	// Without an earlier version, a meal that isn't eaten or changed is the diet's own again.
	const back = old ?? { id: next.id, name: next.name, foods: [], eatenAt: null };
	say({ text, kind: 'check', undo: () => put(id, back) });
	return true;
}

export const nutrition = {
	get status() {
		return status;
	},
	get diet() {
		return diet;
	},
	get meals() {
		return meals;
	},
	get news() {
		return news;
	},
	keepFresh,
	load,

	async undo(t: NutritionMessages): Promise<void> {
		const undo = news?.undo;
		dismiss();
		if (undo && !(await undo())) say({ text: t.saveFailed, kind: 'warning', undo });
	},

	async eat(meal: Meal, t: NutritionMessages): Promise<void> {
		const ok = await saveMeal(meal, { ...meal, eaten: true }, t.eatenNews(meal.name));
		if (!ok) say({ text: t.saveFailed, kind: 'warning' });
	},

	/** No `meal` is food outside the diet. */
	saveDay(
		meal: Meal | null,
		foods: Food[],
		eaten: boolean,
		t: NutritionMessages,
	): Promise<boolean> {
		const ate = eaten && foods.length > 0;
		const next = { id: meal?.id ?? crypto.randomUUID(), name: meal?.name ?? '', foods, eaten: ate };
		const ticked = meal && !meal.extra && ate && !meal.eaten;
		return saveMeal(meal, next, ticked ? t.eatenNews(meal.name) : t.savedNews);
	},

	/** Changes the diet, or makes it from these starting meals. `undo` is offered with `text`. */
	async changeDiet(
		start: { id: string; meals: DietMeal[] },
		change: (content: { name: string; meals: DietMeal[] }) => { name?: string; meals?: DietMeal[] },
		removed?: { text: string; undo: (meals: DietMeal[]) => DietMeal[] },
	): Promise<boolean> {
		const save = (by: typeof change) =>
			inTurn(async () => {
				diet = await changeDiet({ name: '', ...start }, (now) => ({ ...now, ...by(now) }));
			});
		const ok = await save(change);
		if (!ok) return false;
		dismiss();
		if (removed) {
			const undo = () => save((now) => ({ meals: removed.undo(now.meals) }));
			say({ text: removed.text, kind: 'trash', undo });
		}
		return true;
	},

	async removeDiet(t: NutritionMessages): Promise<boolean> {
		const old = diet;
		if (!old) return true;
		const set = (removed: boolean) =>
			inTurn(async () => {
				await setDietRemoved(old.id, removed);
				diet = removed ? null : old;
			});
		const ok = await set(true);
		if (ok) say({ text: t.dietNews, kind: 'trash', undo: () => set(false) });
		return ok;
	},
};
