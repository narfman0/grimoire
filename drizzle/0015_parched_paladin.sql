CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`number` integer NOT NULL,
	`reporter_user_id` text,
	`kind` text NOT NULL,
	`message` text NOT NULL,
	`page` text,
	`user_agent` text,
	`build` text,
	`status` text DEFAULT 'new' NOT NULL,
	`note` text,
	`duplicate_of` integer,
	`fix_commit` text,
	`branch` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch('now') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('now') * 1000) NOT NULL,
	FOREIGN KEY (`reporter_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_number` ON `feedback` (`number`);--> statement-breakpoint
CREATE INDEX `feedback_status` ON `feedback` (`status`);--> statement-breakpoint
CREATE INDEX `feedback_reporter` ON `feedback` (`reporter_user_id`);--> statement-breakpoint
CREATE TABLE `feedback_events` (
	`id` text PRIMARY KEY NOT NULL,
	`feedback_id` text NOT NULL,
	`actor` text NOT NULL,
	`status` text NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (unixepoch('now') * 1000) NOT NULL,
	FOREIGN KEY (`feedback_id`) REFERENCES `feedback`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `feedback_events_feedback` ON `feedback_events` (`feedback_id`);