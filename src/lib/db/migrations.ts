import type { IDBPDatabase, IDBPTransaction } from 'idb';

/** Upgrades the database by one version. Never change one that has shipped; add another. */
export type Migration = (
	db: IDBPDatabase<unknown>,
	tx: IDBPTransaction<unknown, string[], 'versionchange'>,
) => void | Promise<void>;

/** `MIGRATIONS[n]` upgrades from version n to n + 1. */
export const MIGRATIONS: readonly Migration[] = [];
