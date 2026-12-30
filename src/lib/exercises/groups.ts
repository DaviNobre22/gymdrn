import type { Muscle } from './types';

/** How people name what they train, the parts of the filter. Every muscle is in one group. */
export const GROUPS = {
	chest: ['chest'],
	back: ['lats', 'middle-back', 'lower-back', 'traps'],
	shoulders: ['shoulders', 'neck'],
	arms: ['biceps', 'triceps', 'forearms'],
	legs: ['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'],
	core: ['abdominals'],
} as const satisfies Record<string, readonly Muscle[]>;

export type Group = keyof typeof GROUPS;

export const GROUP_NAMES = Object.keys(GROUPS) as Group[];
