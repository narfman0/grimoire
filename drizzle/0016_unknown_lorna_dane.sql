CREATE TABLE `__new_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`content_kind` text,
	`content_slug` text,
	`author_user_id` text,
	`from_version` integer,
	`to_version` integer,
	`feedback_number` integer,
	`body` text,
	`read_at` integer,
	`created_at` integer DEFAULT (unixepoch('now') * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "content_kind", "content_slug", "author_user_id", "from_version", "to_version", "read_at", "created_at") SELECT "id", "user_id", "type", "content_kind", "content_slug", "author_user_id", "from_version", "to_version", "read_at", "created_at" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
CREATE INDEX `notifications_by_user` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_by_created` ON `notifications` (`user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `feedback` ADD `player_note` text;--> statement-breakpoint
ALTER TABLE `feedback` ADD `follow_up_of` integer;
