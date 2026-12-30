import type { Exercise } from './types';

let picked = $state.raw<readonly Exercise[]>([]);

/** What was picked to be added together, in the order it was tapped. */
export const picks = {
	get list(): readonly Exercise[] {
		return picked;
	},

	toggle(exercise: Exercise): void {
		const rest = picked.filter(({ id }) => id !== exercise.id);
		picked = rest.length < picked.length ? rest : [...picked, exercise];
	},

	clear(): void {
		picked = [];
	},
};
