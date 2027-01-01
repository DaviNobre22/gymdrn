import type { Group } from './groups';
import type { Equipment } from './types';

export interface ListState {
	query: string;
	group: Group | '';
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
