import type { Muscle } from './types';

/** What the muscle filter offers, and the main muscles each choice stands for. */
export const GROUPS = {
	chest: ['chest'],
	back: ['lats', 'middle-back'],
	shoulders: ['shoulders'],
	abdominals: ['abdominals'],
	'lower-back': ['lower-back'],
	traps: ['traps', 'neck'],
	arms: ['biceps', 'triceps', 'forearms'],
	biceps: ['biceps'],
	triceps: ['triceps'],
	forearms: ['forearms'],
	legs: ['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'],
	quadriceps: ['quadriceps'],
	hamstrings: ['hamstrings'],
	glutes: ['glutes'],
	calves: ['calves'],
	adductors: ['adductors'],
	abductors: ['abductors'],
} as const satisfies Record<string, readonly Muscle[]>;

export type Group = keyof typeof GROUPS;

/** The parts of the filter. `all` is every muscle of the part at once. */
export const GROUP_SECTIONS: readonly { all?: Group; groups: readonly Group[] }[] = [
	{ groups: ['chest', 'back', 'shoulders', 'abdominals', 'lower-back', 'traps'] },
	{ all: 'arms', groups: ['biceps', 'triceps', 'forearms'] },
	{
		all: 'legs',
		groups: ['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'],
	},
];
