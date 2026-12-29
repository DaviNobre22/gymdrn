let deletedNotice = false;
let addedExerciseId: string | null = null;
let started = false;

export function markRoutineDeleted(): void {
	deletedNotice = true;
}

export function takeRoutineDeleted(): boolean {
	const value = deletedNotice;
	deletedNotice = false;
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
