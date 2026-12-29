export type RoutineNotice = 'deleted' | 'saved' | null;

let notice: RoutineNotice = null;
let addedExerciseId: string | null = null;
let started = false;

export function markRoutineNotice(value: Exclude<RoutineNotice, null>): void {
	notice = value;
}

export function takeRoutineNotice(): RoutineNotice {
	const value = notice;
	notice = null;
	return value;
}

export function markRoutineAdded(exerciseId: string): void {
	addedExerciseId = exerciseId;
}

export function takeRoutineAdded(): string | null {
	const value = addedExerciseId;
	addedExerciseId = null;
	return value;
}

export function markRoutineStarted(): void {
	started = true;
}

export function takeRoutineStarted(): boolean {
	const value = started;
	started = false;
	return value;
}
