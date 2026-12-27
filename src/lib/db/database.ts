import { MIGRATIONS, type Migration } from './migrations';
import type { Database } from './types';

/** An id made on the phone, unique across phones. */
export function newId(): string {
	throw new Error('not implemented');
}

export async function openDatabase(
	_name = 'gymdrn',
	_migrations: readonly Migration[] = MIGRATIONS,
): Promise<Database> {
	throw new Error('not implemented');
}
