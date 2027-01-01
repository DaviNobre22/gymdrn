import type { Kind, Unstamped, Workout, WorkoutSet } from './types';

export interface GeneratedWorkout {
	workout: Unstamped<Workout>;
	sets: Unstamped<WorkoutSet>[];
}

interface ExerciseSpec {
	id: string;
	kind: Kind;
	start: number;
	end: number;
	step: number;
	reps: number;
}

interface Template {
	name: string;
	exercises: readonly ExerciseSpec[];
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const WEEKS = 52 * 5;
const SETS_PER_EXERCISE = 5;
const DAY_OFFSETS = [0, 2, 4, 6] as const;

const weight = (
	id: string,
	start: number,
	end: number,
	reps: number,
	step = 2.5,
): ExerciseSpec => ({
	id,
	kind: 'weight',
	start,
	end,
	step,
	reps,
});

const repsOnly = (id: string, start: number, end: number): ExerciseSpec => ({
	id,
	kind: 'reps',
	start,
	end,
	step: 1,
	reps: 0,
});

const timed = (id: string, start: number, end: number): ExerciseSpec => ({
	id,
	kind: 'time',
	start,
	end,
	step: 5,
	reps: 0,
});

// 30 distinct exercise ids from yuhonas/free-exercise-db across 6 templates.
const TEMPLATES: readonly Template[] = [
	{
		name: 'Push A',
		exercises: [
			weight('Barbell_Bench_Press_-_Medium_Grip', 60, 100, 6),
			weight('Barbell_Incline_Bench_Press_-_Medium_Grip', 45, 77.5, 8),
			weight('Dumbbell_Shoulder_Press', 16, 28, 10, 2),
			weight('Triceps_Pushdown', 20, 35, 12),
			repsOnly('Dips_-_Triceps_Version', 8, 18),
		],
	},
	{
		name: 'Pull A',
		exercises: [
			repsOnly('Pullups', 5, 14),
			weight('Bent_Over_Barbell_Row', 55, 92.5, 8),
			weight('Seated_Cable_Rows', 45, 75, 10),
			weight('Face_Pull', 15, 27.5, 15),
			weight('Barbell_Curl', 25, 42.5, 10),
		],
	},
	{
		name: 'Legs A',
		exercises: [
			weight('Barbell_Squat', 80, 140, 5),
			weight('Romanian_Deadlift', 65, 115, 8),
			weight('Leg_Press', 120, 220, 10, 5),
			weight('Lying_Leg_Curls', 30, 52.5, 12),
			timed('Plank', 45, 120),
		],
	},
	{
		name: 'Push B',
		exercises: [
			weight('Barbell_Shoulder_Press', 37.5, 65, 6),
			weight('Incline_Dumbbell_Press', 20, 34, 10, 2),
			weight('Side_Lateral_Raise', 6, 12, 15, 1),
			weight('Cable_Crossover', 12.5, 25, 12),
			repsOnly('Pushups', 15, 35),
		],
	},
	{
		name: 'Pull B',
		exercises: [
			repsOnly('Chin-Up', 6, 15),
			weight('Barbell_Deadlift', 90, 165, 5),
			weight('One-Arm_Dumbbell_Row', 22, 38, 10, 2),
			weight('Wide-Grip_Lat_Pulldown', 45, 77.5, 10),
			weight('Hammer_Curls', 10, 20, 12, 2),
		],
	},
	{
		name: 'Legs B',
		exercises: [
			weight('Front_Barbell_Squat', 55, 100, 6),
			weight('Leg_Extensions', 35, 65, 12),
			weight('Standing_Calf_Raises', 50, 95, 15, 5),
			repsOnly('Hanging_Leg_Raise', 8, 18),
			timed('Side_Bridge', 30, 90),
		],
	},
];

/** Deterministic 32-bit PRNG (mulberry32). */
function createRng(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return (t ^ (t >>> 14)) >>> 0;
	};
}

function nextInt(rng: () => number, min: number, max: number): number {
	return min + (rng() % (max - min + 1));
}

function nextUuid(rng: () => number): string {
	const words = [rng(), rng(), rng(), rng()];
	const bytes = new Uint8Array(16);
	for (let i = 0; i < 4; i++) {
		const word = words[i] ?? 0;
		bytes[i * 4] = word & 0xff;
		bytes[i * 4 + 1] = (word >>> 8) & 0xff;
		bytes[i * 4 + 2] = (word >>> 16) & 0xff;
		bytes[i * 4 + 3] = (word >>> 24) & 0xff;
	}
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	let hex = '';
	for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function roundToStep(value: number, step: number): number {
	return Math.round(value / step) * step;
}

/** 5 years of finished workouts ending at `end`, oldest first: 4 a week, 25 sets each. For tests only. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #58
export function* fiveYears(options: { end: number; seed: number }): Generator<GeneratedWorkout> {
	const { end, seed } = options;
	const rng = createRng(seed);
	const totalWorkouts = WEEKS * DAY_OFFSETS.length;
	let index = 0;

	for (let week = WEEKS - 1; week >= 0; week--) {
		const weekStart = end - (week + 1) * 7 * DAY;

		for (const dayOffset of DAY_OFFSETS) {
			const template = TEMPLATES[index % TEMPLATES.length];
			if (!template) continue;
			const progress = index / (totalWorkouts - 1);
			const duration = nextInt(rng, 45, 90) * MINUTE;
			const finishedAt =
				weekStart + dayOffset * DAY + nextInt(rng, 8, 20) * HOUR + nextInt(rng, 0, 59) * MINUTE;
			const startedAt = finishedAt - duration;
			const workoutId = nextUuid(rng);
			const exerciseIds = template.exercises.map((exercise) => exercise.id);
			const totalSets = template.exercises.length * SETS_PER_EXERCISE;
			const sets: Unstamped<WorkoutSet>[] = [];
			let setIndex = 0;

			for (const exercise of template.exercises) {
				const base = exercise.start + (exercise.end - exercise.start) * progress;
				for (let order = 0; order < SETS_PER_EXERCISE; order++) {
					const doneAt = startedAt + Math.floor(((setIndex + 1) * duration) / totalSets);
					setIndex++;

					if (exercise.kind === 'weight') {
						const jitter = nextInt(rng, -1, 1) * exercise.step;
						const value = Math.max(exercise.step, roundToStep(base + jitter, exercise.step));
						const reps = Math.max(1, exercise.reps + (order === SETS_PER_EXERCISE - 1 ? -1 : 0));
						sets.push({
							id: nextUuid(rng),
							workoutId,
							exerciseId: exercise.id,
							order,
							kind: 'weight',
							weight: value,
							reps,
							seconds: null,
							doneAt,
						});
					} else if (exercise.kind === 'reps') {
						const fatigue = order >= 3 ? 1 : 0;
						const reps = Math.max(1, Math.round(base) + nextInt(rng, -1, 1) - fatigue);
						sets.push({
							id: nextUuid(rng),
							workoutId,
							exerciseId: exercise.id,
							order,
							kind: 'reps',
							weight: null,
							reps,
							seconds: null,
							doneAt,
						});
					} else {
						const seconds = Math.max(
							10,
							roundToStep(base + nextInt(rng, -1, 1) * exercise.step, exercise.step),
						);
						sets.push({
							id: nextUuid(rng),
							workoutId,
							exerciseId: exercise.id,
							order,
							kind: 'time',
							weight: null,
							reps: null,
							seconds,
							doneAt,
						});
					}
				}
			}

			yield {
				workout: {
					id: workoutId,
					name: template.name,
					startedAt,
					finishedAt,
					exerciseIds,
				},
				sets,
			};
			index++;
		}
	}
}
