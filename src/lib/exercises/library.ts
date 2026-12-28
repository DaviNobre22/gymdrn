import type { CustomExercise } from '#lib/db/types.ts';
import type { Language } from '#lib/i18n/language.ts';
import type { Exercise } from './types';

export interface Instructions {
	steps: string[];
	/** The language the steps are in: English when there is no Portuguese text. */
	language: Language;
}

/** Turns a saved custom exercise into one the list, search and pages can show. */
export function fromCustom(_custom: CustomExercise): Exercise {
	throw new Error('not implemented');
}

/** The library and the custom exercises, in no particular order. */
export async function loadExercises(): Promise<Exercise[]> {
	throw new Error('not implemented');
}

/** Picks an exercise's steps, falling back to English. `null` when it has none in either. */
export async function loadInstructions(
	_id: string,
	_language: Language,
	_read: (language: Language) => Promise<Record<string, string[]>>,
): Promise<Instructions | null> {
	throw new Error('not implemented');
}
