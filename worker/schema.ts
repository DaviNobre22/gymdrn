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
		clientId: text('client_id'),
		tokenExpiresAt: integer('token_expires_at'),
		refreshHash: text('refresh_hash').unique(),
		previousRefreshHash: text('previous_refresh_hash'),
		renewSalt: text('renew_salt'),
		canWrite: integer('can_write', { mode: 'boolean' }).notNull().default(false),
	},
	(table) => [
		index('agents_user_idx').on(table.userId),
		index('agents_prev_refresh_idx').on(table.previousRefreshHash),
	],
);

export const agentRequests = sqliteTable(
	'agent_requests',
	{
		id: text('id').primaryKey(),
		browserHash: text('browser_hash').notNull().unique(),
		queryHash: text('query_hash').notNull(),
		number: text('number').notNull().unique(),
		clientId: text('client_id').notNull(),
		redirectUri: text('redirect_uri').notNull(),
		codeChallenge: text('code_challenge').notNull(),
		state: text('state'),
		userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
		status: text('status').notNull(),
		codeHash: text('code_hash').unique(),
		codeExpiresAt: integer('code_expires_at'),
		agentId: text('agent_id'),
		createdAt: integer('created_at').notNull(),
		expiresAt: integer('expires_at').notNull(),
		approvedAt: integer('approved_at'),
		/** Whether the person was told it can change routines when they said yes. */
		canWrite: integer('can_write', { mode: 'boolean' }).notNull().default(false),
	},
	(table) => [
		index('agent_requests_expires_idx').on(table.expiresAt),
		index('agent_requests_user_idx').on(table.userId),
	],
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
