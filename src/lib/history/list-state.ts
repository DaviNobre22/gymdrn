let savedScrollY: number | null = null;
let deletedNotice = false;

export function saveHistoryScroll(scrollY: number | null): void {
	savedScrollY = scrollY;
}

export function peekHistoryScroll(): number | null {
	return savedScrollY;
}

export function markWorkoutDeleted(): void {
	deletedNotice = true;
}

export function takeWorkoutDeleted(): boolean {
	const value = deletedNotice;
	deletedNotice = false;
	return value;
}
