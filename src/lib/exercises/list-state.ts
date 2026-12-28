import type { Equipment, Muscle } from './types';

export interface ListState {
	query: string;
	muscle: Muscle | '';
	equipment: Equipment | '';
	scrollY: number;
}

let saved: ListState | null = null;

export function saveListState(state: ListState | null): void {
	saved = state;
}

export function peekListState(): ListState | null {
	return saved;
}
