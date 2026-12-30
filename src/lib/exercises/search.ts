import type { Language } from '#lib/i18n/language.ts';
import type { Equipment, Exercise, Muscle } from './types';

export interface Filters {
	query: string;
	muscle: Muscle | null;
	equipment: Equipment | null;
}

interface FoldedName {
	spaced: string;
	tight: string;
	words: string[];
	wordStarts: number[];
}

interface Entry {
	exercise: Exercise;
	active: FoldedName;
	other: FoldedName;
}

function fold(text: string): FoldedName {
	const spaced = text
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		.toLowerCase()
		.replaceAll(/['’]/g, '')
		.replaceAll(/[^a-z0-9]+/g, ' ')
		.trim();
	const words = spaced ? spaced.split(' ') : [];
	const wordStarts: number[] = [];
	let offset = 0;
	for (const word of words) {
		wordStarts.push(offset);
		offset += word.length;
	}
	return { spaced, tight: words.join(''), words, wordStarts };
}

function matchesTerm(name: FoldedName, term: string): boolean {
	if (name.spaced.includes(term)) return true;
	if (!name.tight.includes(term)) return false;
	for (const start of name.wordStarts) {
		if (name.tight.startsWith(term, start)) return true;
	}
	return false;
}

function matchesAll(name: FoldedName, terms: readonly string[]): boolean {
	for (const term of terms) {
		if (!matchesTerm(name, term)) return false;
	}
	return true;
}

function everyTermStartsWord(name: FoldedName, terms: readonly string[]): boolean {
	for (const term of terms) {
		let matched = false;
		for (const word of name.words) {
			if (word.startsWith(term)) {
				matched = true;
				break;
			}
		}
		if (!matched) return false;
	}
	return true;
}

/** Prepares the exercises for one language, so that each search only compares text. */
export function createSearch(
	exercises: readonly Exercise[],
	language: Language,
): (filters: Filters) => Exercise[] {
	const otherLanguage: Language = language === 'pt' ? 'en' : 'pt';
	const collator = new Intl.Collator(language, { sensitivity: 'base' });
	const entries: Entry[] = exercises
		.map((exercise) => ({
			exercise,
			active: fold(exercise[language]),
			other: fold(exercise[otherLanguage]),
		}))
		.sort((a, b) => collator.compare(a.exercise[language], b.exercise[language]));

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
	return (filters: Filters): Exercise[] => {
		const { muscle, equipment } = filters;
		const query = fold(filters.query);

		if (query.words.length === 0) {
			if (!muscle && !equipment) return entries.map((entry) => entry.exercise);
			const result: Exercise[] = [];
			for (const entry of entries) {
				if (equipment && entry.exercise.equipment !== equipment) continue;
				if (muscle && !entry.exercise.primary.includes(muscle)) continue;
				result.push(entry.exercise);
			}
			return result;
		}

		const startsName: Exercise[] = [];
		const startsWords: Exercise[] = [];
		const otherActive: Exercise[] = [];
		const otherLanguageMatches: Exercise[] = [];
		const terms = query.words;
		const singleTerm = terms.length === 1;

		for (const entry of entries) {
			if (equipment && entry.exercise.equipment !== equipment) continue;
			if (muscle && !entry.exercise.primary.includes(muscle)) continue;

			if (matchesAll(entry.active, terms)) {
				if (
					entry.active.spaced.startsWith(query.spaced) ||
					(singleTerm && entry.active.tight.startsWith(query.tight))
				) {
					startsName.push(entry.exercise);
				} else if (everyTermStartsWord(entry.active, terms)) {
					startsWords.push(entry.exercise);
				} else {
					otherActive.push(entry.exercise);
				}
			} else if (matchesAll(entry.other, terms)) {
				otherLanguageMatches.push(entry.exercise);
			}
		}

		return startsName.concat(startsWords, otherActive, otherLanguageMatches);
	};
}
