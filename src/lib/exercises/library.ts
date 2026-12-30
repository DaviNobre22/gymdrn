import { database } from '#lib/db/index.ts';
import type { CustomExercise } from '#lib/db/types.ts';
import type { Language } from '#lib/i18n/language.ts';
import instructionsEnUrl from './data/instructions.en.json?url';
import instructionsPtUrl from './data/instructions.pt.json?url';
import { EQUIPMENT, type Equipment, type Exercise, MUSCLES, type Muscle } from './types';

export interface Instructions {
	steps: string[];
	/** The language the steps are in: English when there is no Portuguese text. */
	language: Language;
}

const MUSCLE_KEYS = new Set<string>(MUSCLES);
const EQUIPMENT_KEYS = new Set<string>(EQUIPMENT);

let cachedList: Promise<Omit<Exercise, 'custom'>[]> | null = null;

function loadLibraryList(): Promise<Omit<Exercise, 'custom'>[]> {
	if (!cachedList) {
		cachedList = import('./data/list.json')
			.then((module) => module.default as Omit<Exercise, 'custom'>[])
			.catch((error: unknown) => {
				cachedList = null;
				throw error;
			});
	}
	return cachedList;
}

/** Turns a saved custom exercise into one the list, search and pages can show. */
export function fromCustom(custom: CustomExercise): Exercise {
	return {
		id: custom.id,
		en: custom.name,
		pt: custom.name,
		kind: custom.kind,
		equipment:
			custom.equipment !== null && EQUIPMENT_KEYS.has(custom.equipment)
				? (custom.equipment as Equipment)
				: null,
		primary: custom.primaryMuscles.filter((muscle): muscle is Muscle => MUSCLE_KEYS.has(muscle)),
		secondary: custom.secondaryMuscles.filter((muscle): muscle is Muscle =>
			MUSCLE_KEYS.has(muscle),
		),
		custom: true,
	};
}

let lastLoaded: { custom: string; exercises: Exercise[] } | null = null;

/**
 * The library and the custom exercises, in no particular order. The same array as before while
 * nothing changed, so what was prepared from it (see `createSearch`) can be used again.
 */
export async function loadExercises(): Promise<Exercise[]> {
	const [base, db] = await Promise.all([loadLibraryList(), database()]);
	const custom = await db.list('customExercises');
	const key = custom.map(({ id, updatedAt }) => `${id} ${updatedAt}`).join();
	if (lastLoaded?.custom !== key) {
		lastLoaded = {
			custom: key,
			exercises: [
				...base.map((exercise) => ({ ...exercise, custom: false })),
				...custom.map(fromCustom),
			],
		};
	}
	return lastLoaded.exercises;
}

/** Finds a single library or custom exercise by id, including notes for custom ones. */
export async function findExercise(
	id: string,
): Promise<{ exercise: Exercise; notes: string } | null> {
	const [base, db] = await Promise.all([loadLibraryList(), database()]);
	const found = base.find((exercise) => exercise.id === id);
	if (found) return { exercise: { ...found, custom: false }, notes: '' };
	const custom = await db.get('customExercises', id);
	if (!custom) return null;
	return { exercise: fromCustom(custom), notes: custom.notes };
}

/** Fetches one language's instructions file without keeping the whole map in memory. */
export async function fetchInstructionsFile(language: Language): Promise<Record<string, string[]>> {
	const url = language === 'pt' ? instructionsPtUrl : instructionsEnUrl;
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Failed to fetch ${language} instructions: ${response.status}`);
	return (await response.json()) as Record<string, string[]>;
}

/** Picks an exercise's steps, falling back to English. `null` when it has none in either. */
export async function loadInstructions(
	id: string,
	language: Language,
	read: (language: Language) => Promise<Record<string, string[]>>,
): Promise<Instructions | null> {
	const first = await read(language);
	if (Object.hasOwn(first, id)) {
		const steps = first[id];
		if (steps && steps.length > 0) return { steps, language };
	}
	if (language === 'en') return null;
	const fallback = await read('en');
	if (Object.hasOwn(fallback, id)) {
		const steps = fallback[id];
		if (steps && steps.length > 0) return { steps, language: 'en' };
	}
	return null;
}
