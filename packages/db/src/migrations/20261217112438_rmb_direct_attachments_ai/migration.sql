CREATE TABLE `ai_settings` (
	`id` text PRIMARY KEY,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`base_url` text,
	`encrypted_key` text,
	`key_hint` text,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` text PRIMARY KEY,
	`simulation_id` text,
	`purchase_order_id` text,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`file_path` text NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_attachments_simulation_id_simulations_id_fk` FOREIGN KEY (`simulation_id`) REFERENCES `simulations`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_attachments_purchase_order_id_purchase_orders_id_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_attachments_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE SET NULL,
	CONSTRAINT "attachments_size_positive" CHECK("size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `fcfa_per_rmb` real;--> statement-breakpoint
CREATE INDEX `attachments_simulation_idx` ON `attachments` (`simulation_id`);--> statement-breakpoint
CREATE INDEX `attachments_purchase_order_idx` ON `attachments` (`purchase_order_id`);