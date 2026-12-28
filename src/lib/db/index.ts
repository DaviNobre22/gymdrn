import { openDatabase } from './database';
import type { Database } from './types';

let pending: Promise<Database> | null = null;

/** Opens the shared database on first use, retrying on the next call if opening fails. */
export function database(): Promise<Database> {
	if (!pending) {
		pending = openDatabase().catch((error: unknown) => {
			pending = null;
			throw error;
		});
	}
	return pending;
}
