import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	isOwner: integer('is_owner', { mode: 'boolean' }).notNull().default(false),
	rev: integer('rev').notNull().default(0),
	createdAt: integer('created_at').notNull(),
});

export const invites = sqliteTable(
	'invites',
	{
		codeHash: text('code_hash').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		createdAt: integer('created_at').notNull(),
		expiresAt: integer('expires_at').notNull(),
		usedAt: integer('used_at'),
		sessionId: text('session_id'),
	},
	(table) => [index('invites_user_idx').on(table.userId)],
);

export const sessions = sqliteTable(
	'sessions',
	{
		id: text('id').primaryKey(),
		tokenHash: text('token_hash').notNull().unique(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		phone: text('phone').notNull(),
		createdAt: integer('created_at').notNull(),
		lastSeenAt: integer('last_seen_at').notNull(),
	},
	(table) => [index('sessions_user_idx').on(table.userId)],
);

export const agents = sqliteTable(
	'agents',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		tokenHash: text('token_hash').notNull().unique(),
		createdAt: integer('created_at').notNull(),
		lastSeenAt: integer('last_seen_at').notNull(),
	},
	(table) => [index('agents_user_idx').on(table.userId)],
);

export const records = sqliteTable(
	'records',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		kind: text('kind').notNull(),
		id: text('id').notNull(),
		seq: integer('seq').notNull(),
		data: text('data').notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.kind, table.id] }),
		uniqueIndex('records_user_seq_idx').on(table.userId, table.seq),
	],
);

export const attempts = sqliteTable(
	'attempts',
	{
		key: text('key').primaryKey(),
		count: integer('count').notNull(),
		resetsAt: integer('resets_at').notNull(),
	},
	// Old tries are removed at each new one. Without it, strangers could make that read the whole
	// table every time and use up the free plan's daily reads.
	(table) => [index('attempts_resets_idx').on(table.resetsAt)],
);
