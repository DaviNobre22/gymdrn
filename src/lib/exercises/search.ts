import type { Language } from '#lib/i18n/language.ts';
import type { Equipment, Exercise, Muscle } from './types';

export interface Filters {
	query: string;
	muscle: Muscle | null;
	equipment: Equipment | null;
}

/** Prepares the exercises for one language, so that each search only compares text. */
export function createSearch(
	_exercises: readonly Exercise[],
	_language: Language,
): (filters: Filters) => Exercise[] {
	throw new Error('not implemented');
}
