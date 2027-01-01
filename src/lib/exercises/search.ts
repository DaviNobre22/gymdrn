import type { Language } from '#lib/i18n/language.ts';
import type { Equipment, Exercise, Muscle } from './types';

export interface Filters {
	query: string;
	/** Any of these as a main muscle. */
	muscles: readonly Muscle[] | null;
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

/** Folding and sorting every name takes long enough to feel, so one list is only prepared once. */
const prepared = new WeakMap<readonly Exercise[], Partial<Record<Language, Entry[]>>>();

function prepare(exercises: readonly Exercise[], language: Language): Entry[] {
	const languages = prepared.get(exercises) ?? {};
	prepared.set(exercises, languages);
	const ready = languages[language];
	if (ready) return ready;
	const otherLanguage: Language = language === 'pt' ? 'en' : 'pt';
	const collator = new Intl.Collator(language, { sensitivity: 'base' });
	const entries = exercises
		.map((exercise) => ({
			exercise,
			active: fold(exercise[language]),
			other: fold(exercise[otherLanguage]),
		}))
		.sort((a, b) => collator.compare(a.exercise[language], b.exercise[language]));
	languages[language] = entries;
	return entries;
}

/**
 * Prepares the exercises for one language, so that each search only compares text.
 * The `known` ids come first, in their order, and the others in alphabetical order.
 */
export function createSearch(
	exercises: readonly Exercise[],
	language: Language,
	known: readonly string[] = [],
): (filters: Filters) => Exercise[] {
	const alphabetical = prepare(exercises, language);
	const places = new Map([...new Set(known)].map((id, place) => [id, place]));
	const placeOf = ({ exercise }: Entry) => places.get(exercise.id) ?? known.length;
	const entries =
		known.length === 0 ? alphabetical : alphabetical.toSorted((a, b) => placeOf(a) - placeOf(b));

	return ({ query: text, muscles, equipment }: Filters): Exercise[] => {
		const query = fold(text);
		const terms = query.words;
		const singleTerm = terms.length === 1;

		const all: Exercise[] = [];
		const wholeName: Exercise[] = [];
		const knownMatches: Exercise[] = [];
		const startsName: Exercise[] = [];
		const startsWords: Exercise[] = [];
		const otherActive: Exercise[] = [];
		const otherLanguageMatches: Exercise[] = [];

		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
		const groupOf = ({ exercise, active, other }: Entry): Exercise[] | null => {
			if (terms.length === 0) return all;
			const isActive = matchesAll(active, terms);
			if (!isActive && !matchesAll(other, terms)) return null;
			if (isActive && active.spaced === query.spaced) return wholeName;
			if (places.has(exercise.id)) return knownMatches;
			if (!isActive) return otherLanguageMatches;
			const start =
				active.spaced.startsWith(query.spaced) ||
				(singleTerm && active.tight.startsWith(query.tight));
			if (!start && !everyTermStartsWord(active, terms)) return otherActive;
			return start ? startsName : startsWords;
		};

		for (const entry of entries) {
			if (equipment && entry.exercise.equipment !== equipment) continue;
			if (muscles && !entry.exercise.primary.some((muscle) => muscles.includes(muscle))) continue;
			groupOf(entry)?.push(entry.exercise);
		}
		return all.concat(
			wholeName,
			knownMatches,
			startsName,
			startsWords,
			otherActive,
			otherLanguageMatches,
		);
	};
}
