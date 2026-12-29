let deletedNotice = false;
let addedExerciseId: string | null = null;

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
