import type { Kind } from '../db/types';
import type { Exercise } from '../exercises/types';
import type { HevyExercise } from './hevy';

/** Hevy's name to our library id, only where it is surely the same exercise. */
export const HEVY_NAMES: Readonly<Record<string, string>> = {
	'Arnold Press (Dumbbell)': 'Arnold_Dumbbell_Press',
	'Bench Press (Barbell)': 'Barbell_Bench_Press_-_Medium_Grip',
	'Bench Press (Smith Machine)': 'Smith_Machine_Bench_Press',
	'Bent Over Row (Barbell)': 'Bent_Over_Barbell_Row',
	'Bicep Curl (Barbell)': 'Barbell_Curl',
	'Bicep Curl (Dumbbell)': 'Dumbbell_Bicep_Curl',
	'Butterfly (Pec Deck)': 'Butterfly',
	'Cable Fly Crossovers': 'Cable_Crossover',
	'Chest Dip': 'Dips_-_Chest_Version',
	'Chest Fly (Dumbbell)': 'Dumbbell_Flyes',
	'Chest Fly (Machine)': 'Butterfly',
	'Chin Up': 'Chin-Up',
	'Concentration Curl': 'Concentration_Curls',
	Crunch: 'Crunches',
	'Crunch (Machine)': 'Ab_Crunch_Machine',
	'EZ Bar Biceps Curl': 'EZ-Bar_Curl',
	'Face Pull': 'Face_Pull',
	'Front Raise (Cable)': 'Front_Cable_Raise',
	'Front Squat': 'Front_Barbell_Squat',
	'Goblet Squat': 'Goblet_Squat',
	'Hack Squat (Machine)': 'Hack_Squat',
	'Hammer Curl (Dumbbell)': 'Hammer_Curls',
	'Hip Abduction (Machine)': 'Thigh_Abductor',
	'Hip Adduction (Machine)': 'Thigh_Adductor',
	'Hip Thrust (Barbell)': 'Barbell_Hip_Thrust',
	'Incline Bench Press (Barbell)': 'Barbell_Incline_Bench_Press_-_Medium_Grip',
	'Incline Bench Press (Dumbbell)': 'Incline_Dumbbell_Press',
	'Incline Bench Press (Smith Machine)': 'Smith_Machine_Incline_Bench_Press',
	'Lateral Raise (Dumbbell)': 'Side_Lateral_Raise',
	'Leg Extension (Machine)': 'Leg_Extensions',
	'Leg Press (Machine)': 'Leg_Press',
	'Low Cable Fly Crossovers': 'Low_Cable_Crossover',
	'Lying Leg Curl (Machine)': 'Lying_Leg_Curls',
	'Overhead Press (Barbell)': 'Standing_Military_Press',
	'Preacher Curl (Barbell)': 'Preacher_Curl',
	'Preacher Curl (Machine)': 'Machine_Preacher_Curls',
	'Pull Up': 'Pullups',
	'Push Up': 'Pushups',
	'Rear Delt Reverse Fly (Cable)': 'Cable_Rear_Delt_Fly',
	'Rear Delt Reverse Fly (Machine)': 'Reverse_Machine_Flyes',
	'Romanian Deadlift (Barbell)': 'Romanian_Deadlift',
	'Seated Incline Curl (Dumbbell)': 'Incline_Dumbbell_Curl',
	'Seated Lateral Raise (Dumbbell)': 'Seated_Side_Lateral_Raise',
	'Seated Leg Curl (Machine)': 'Seated_Leg_Curl',
	'Shoulder Press (Dumbbell)': 'Dumbbell_Shoulder_Press',
	'Single Leg Extensions': 'Single-Leg_Leg_Extension',
	'Squat (Barbell)': 'Barbell_Squat',
	'Squat (Smith Machine)': 'Smith_Machine_Squat',
	'Standing Calf Raise (Machine)': 'Standing_Calf_Raises',
	'Standing Leg Curls': 'Standing_Leg_Curl',
	'Triceps Pushdown': 'Triceps_Pushdown',
	'Triceps Rope Pushdown': 'Triceps_Pushdown_-_Rope_Attachment',
};

function normalize(text: string): string {
	const cleaned = text
		.normalize('NFD')
		.replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
		.normalize('NFC')
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
		.replace(/(^|\s)\p{M}+/gu, '$1')
		.replace(/\s+/g, ' ')
		.trim();
	if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) return '';
	return cleaned.split(' ').sort().join(' ');
}

function keyOf(kind: Kind, name: string): string | undefined {
	const normalized = normalize(name);
	return normalized ? `${kind}\0${normalized}` : undefined;
}

/** Exercise ids by what they measure and their name, in both languages. */
function idsByKey(exercises: readonly Exercise[]): Map<string, Set<string>> {
	const ids = new Map<string, Set<string>>();
	for (const { id, kind, en, pt } of exercises) {
		for (const key of [keyOf(kind, en), keyOf(kind, pt)]) {
			if (key) ids.set(key, (ids.get(key) ?? new Set()).add(id));
		}
	}
	return ids;
}

/** Never chooses between two. */
function onlyOne(ids: Set<string> | undefined): string | undefined {
	return ids?.size === 1 ? [...ids][0] : undefined;
}

/** Hevy name to exercise id. Names without a sure match are absent. */
export function matchExercises(
	found: readonly HevyExercise[],
	exercises: readonly Exercise[],
): Map<string, string> {
	const library = exercises.filter(({ custom }) => !custom);
	const libraryById = new Map(library.map((exercise) => [exercise.id, exercise]));
	const libraryByKey = idsByKey(library);
	const ownByKey = idsByKey(exercises.filter(({ custom }) => custom));

	const find = ({ name, kind }: HevyExercise): string | undefined => {
		const key = keyOf(kind, name);
		if (!key) return undefined;
		const own = ownByKey.get(key);
		if (own) return onlyOne(own);
		const mapped = Object.hasOwn(HEVY_NAMES, name)
			? libraryById.get(HEVY_NAMES[name] ?? '')
			: undefined;
		return mapped?.kind === kind ? mapped.id : onlyOne(libraryByKey.get(key));
	};

	const result = new Map<string, string>();
	for (const item of found) {
		const id = find(item);
		if (id) result.set(item.name, id);
	}
	return result;
}
