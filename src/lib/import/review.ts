import type { Kind } from '../db/types';
import type { Exercise } from '../exercises/types';
import type { HevyExercise } from './hevy';
import { matchExercises } from './match';

export interface ReviewRow {
	name: string;
	kind: Kind;
	sets: number;
	/** null: it becomes a new own exercise. */
	exercise: Exercise | null;
	/** What it gets without the person's pick. */
	suggestion: Exercise | null;
}

/** `picks`: Hevy name to exercise id, or null for "keep as my own". Keeps the order of `found`. */
export function reviewRows(
	found: readonly HevyExercise[],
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
		const valid = (id: string | undefined): Exercise | null => {
			if (!id) return null;
			const exercise = byId.get(id);
			return exercise && exercise.kind === item.kind ? exercise : null;
		};

		let suggestion: Exercise | null = null;
		if (remembered.has(item.name)) {
			const rememberedId = remembered.get(item.name);
			const matched = valid(rememberedId);
			if (matched) {
				suggestion = matched;
			} else if (rememberedId?.startsWith('hevy-') && !byId.has(rememberedId)) {
				// Own exercise deleted since: stay own instead of matching automatically.
				suggestion = null;
			} else {
				suggestion = valid(auto.get(item.name));
			}
		} else {
			suggestion = valid(auto.get(item.name));
		}

		let exercise: Exercise | null = suggestion;
		if (picks.has(item.name)) {
			const pickedId = picks.get(item.name);
			if (pickedId === null) {
				exercise = null;
			} else {
				const picked = valid(pickedId);
				if (picked) exercise = picked;
			}
		}

		return {
			name: item.name,
			kind: item.kind,
			sets: item.sets,
			exercise,
			suggestion,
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
