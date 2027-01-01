import type { Kind } from '../db/types';
import type { Exercise } from '../exercises/types';
import type { HevyExercise } from './hevy';
import { matchExercises } from './match';

export interface FoundExercise extends HevyExercise {
	/** The id of this name's own exercise, whether or not it exists yet. */
	ownId: string;
}

export interface ReviewRow {
	name: string;
	kind: Kind;
	sets: number;
	/** null: it becomes a new own exercise. */
	exercise: Exercise | null;
	/** What it gets without the person's pick. */
	suggestion: Exercise | null;
	/** The own exercise this name already has. An import adds to it, so it is never made twice. */
	own: Exercise | null;
}

/** `picks`: Hevy name to exercise id, or null for "keep as my own". Keeps the order of `found`. */
export function reviewRows(
	found: readonly FoundExercise[],
	remembered: ReadonlyMap<string, string>,
	picks: ReadonlyMap<string, string | null>,
	exercises: readonly Exercise[],
): ReviewRow[] {
	const byId = new Map<string, Exercise>();
	for (const exercise of exercises) {
		byId.set(exercise.id, exercise);
	}
	const auto = matchExercises(found, exercises);

	return found.map((item) => {
		const own = byId.get(item.ownId) ?? null;
		const valid = (id: string | undefined): Exercise | null => {
			if (!id) return null;
			// The person's own stays theirs, even if this file measures it another way.
			if (id === item.ownId) return own;
			const exercise = byId.get(id);
			return exercise && exercise.kind === item.kind ? exercise : null;
		};

		const rememberedId = remembered.get(item.name);
		let suggestion = valid(rememberedId);
		// Own exercise deleted since: stay own instead of matching automatically.
		const deletedOwn = rememberedId?.startsWith('hevy-') && !byId.has(rememberedId);
		if (!suggestion && !deletedOwn) suggestion = valid(auto.get(item.name));

		const pickedId = picks.get(item.name);
		const exercise = pickedId === null ? own : (valid(pickedId) ?? suggestion ?? own);

		return {
			name: item.name,
			kind: item.kind,
			sets: item.sets,
			exercise,
			suggestion,
			own,
		};
	});
}

/** For `saveImport`: rows with an exercise only. */
export function toMatches(rows: readonly ReviewRow[]): Map<string, string> {
	const matches = new Map<string, string>();
	for (const row of rows) {
		if (row.exercise) matches.set(row.name, row.exercise.id);
	}
	return matches;
}

interface NameScore {
	outside: number;
	inside: number;
	words: number;
}

function foldWords(text: string): string[] {
	return text
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
		.trim()
		.split(' ')
		.filter(Boolean);
}

function keyWords(words: readonly string[]): Set<string> {
	const set = new Set<string>();
	for (const word of words) {
		const stem = word.endsWith('s') ? word.slice(0, -1) : word;
		if (stem.length >= 3) set.add(stem);
	}
	return set;
}

function countShared(words: ReadonlySet<string>, target: ReadonlySet<string>): number {
	let count = 0;
	for (const word of words) {
		if (target.has(word)) count++;
	}
	return count;
}

function scoreName(
	text: string,
	mainWords: ReadonlySet<string>,
	bracketWords: ReadonlySet<string>,
): NameScore {
	const words = foldWords(text);
	const keys = keyWords(words);
	return {
		outside: countShared(keys, mainWords),
		inside: countShared(keys, bracketWords),
		words: words.length,
	};
}

function compareScores(a: NameScore, b: NameScore): number {
	return b.outside - a.outside || b.inside - a.inside || a.words - b.words;
}

/**
 * Puts exercises sharing words with `name` (outside its last brackets) first,
 * comparing both languages and keeping the given order within ties and the rest.
 */
export function closestFirst(name: string, exercises: readonly Exercise[]): Exercise[] {
	const lastOpen = name.lastIndexOf('(');
	const lastClose = lastOpen >= 0 ? name.indexOf(')', lastOpen) : -1;
	const hasBrackets = lastOpen >= 0 && lastClose > lastOpen;
	const mainPart = hasBrackets ? `${name.slice(0, lastOpen)} ${name.slice(lastClose + 1)}` : name;
	const bracketPart = hasBrackets ? name.slice(lastOpen + 1, lastClose) : '';

	const mainWords = keyWords(foldWords(mainPart));
	if (mainWords.size === 0) return [...exercises];
	const bracketWords = keyWords(foldWords(bracketPart));

	const close: { exercise: Exercise; score: NameScore; index: number }[] = [];
	const rest: Exercise[] = [];

	for (let index = 0; index < exercises.length; index++) {
		const exercise = exercises[index];
		if (!exercise) continue;
		const enScore = scoreName(exercise.en, mainWords, bracketWords);
		const ptScore = scoreName(exercise.pt, mainWords, bracketWords);
		const score = compareScores(enScore, ptScore) <= 0 ? enScore : ptScore;
		if (score.outside > 0) {
			close.push({ exercise, score, index });
		} else {
			rest.push(exercise);
		}
	}

	close.sort((a, b) => compareScores(a.score, b.score) || a.index - b.index);
	return close.map((entry) => entry.exercise).concat(rest);
}
