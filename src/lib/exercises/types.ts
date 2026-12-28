import type { Kind } from '#lib/db/types.ts';

export const MUSCLES = [
	'abdominals',
	'abductors',
	'adductors',
	'biceps',
	'calves',
	'chest',
	'forearms',
	'glutes',
	'hamstrings',
	'lats',
	'lower-back',
	'middle-back',
	'neck',
	'quadriceps',
	'shoulders',
	'traps',
	'triceps',
] as const;

export const EQUIPMENT = [
	'bands',
	'barbell',
	'body-only',
	'cable',
	'dumbbell',
	'exercise-ball',
	'ez-bar',
	'foam-roll',
	'kettlebells',
	'machine',
	'medicine-ball',
	'other',
] as const;

export type Muscle = (typeof MUSCLES)[number];
export type Equipment = (typeof EQUIPMENT)[number];

/** What a list, a search or a workout needs to know about an exercise. */
export interface Exercise {
	id: string;
	/** The name in each language. A custom exercise has the same one in both. */
	en: string;
	pt: string;
	kind: Kind;
	equipment: Equipment | null;
	primary: Muscle[];
	secondary: Muscle[];
	custom: boolean;
}
