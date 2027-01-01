ALTER TABLE `agent_requests` ADD `can_write` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `can_write` integer DEFAULT false NOT NULL;