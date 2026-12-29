import {
	type DrizzleSQLiteSnapshotJSON,
	generateSQLiteDrizzleJson,
	generateSQLiteMigration,
} from 'drizzle-kit/api';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as schema from './schema';
import { type Server, startServer } from './test/server';

const snapshots = import.meta.glob<DrizzleSQLiteSnapshotJSON>('./migrations/meta/*_snapshot.json', {
	import: 'default',
	eager: true,
});

/** The SQL that would take the database from its last migration to `tables`. */
async function missing(tables: Record<string, unknown>): Promise<string[]> {
	const last = Object.keys(snapshots).sort().at(-1);
	const migrated = last && snapshots[last];
	if (!migrated) throw new Error('There are no migrations');
	return generateSQLiteMigration(migrated, await generateSQLiteDrizzleJson(tables));
}

let server: Server;
beforeAll(async () => {
	server = await startServer();
}, 30_000);
afterAll(() => server?.stop());

test('the migrations match the schema (if not: bun run db:generate)', async () => {
	expect(await missing(schema)).toEqual([]);
});

test('a change to the schema without its migration is noticed', async () => {
	const extra = sqliteTable('extra', { id: text('id').primaryKey(), n: integer('n') });
	expect((await missing({ ...schema, extra })).join()).toContain('CREATE TABLE `extra`');
});

// The snapshot is drizzle-kit's own note; this is what the SQL files really made.
test('the migrated database has every table and column of the schema', async () => {
	const { tables } = await generateSQLiteDrizzleJson(schema);
	const described = Object.values(tables) as { name: string; columns: object }[];
	expect(described.length).toBeGreaterThan(0);
	for (const { name, columns } of described) {
		const { results } = await server.DB.prepare(
			`SELECT name FROM pragma_table_info('${name}')`,
		).all();
		expect(results.map((row) => row.name).sort(), name).toEqual(Object.keys(columns).sort());
	}
});
