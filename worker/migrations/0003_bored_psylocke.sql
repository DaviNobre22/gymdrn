CREATE TABLE `agent_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`browser_hash` text NOT NULL,
	`query_hash` text NOT NULL,
	`number` text NOT NULL,
	`client_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`state` text,
	`user_id` text,
	`status` text NOT NULL,
	`code_hash` text,
	`code_expires_at` integer,
	`agent_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`approved_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_requests_browser_hash_unique` ON `agent_requests` (`browser_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_requests_number_unique` ON `agent_requests` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_requests_code_hash_unique` ON `agent_requests` (`code_hash`);--> statement-breakpoint
CREATE INDEX `agent_requests_expires_idx` ON `agent_requests` (`expires_at`);--> statement-breakpoint
CREATE INDEX `agent_requests_user_idx` ON `agent_requests` (`user_id`);--> statement-breakpoint
ALTER TABLE `agents` ADD `client_id` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `token_expires_at` integer;--> statement-breakpoint
ALTER TABLE `agents` ADD `refresh_hash` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `previous_refresh_hash` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `renew_salt` text;--> statement-breakpoint
CREATE UNIQUE INDEX `agents_refresh_hash_unique` ON `agents` (`refresh_hash`);--> statement-breakpoint
CREATE INDEX `agents_prev_refresh_idx` ON `agents` (`previous_refresh_hash`);