ALTER TABLE "label_counter_values" ADD COLUMN "recovery" text;--> statement-breakpoint
ALTER TABLE "label_datasets" ADD COLUMN "undo" jsonb;--> statement-breakpoint
ALTER TABLE "label_labels" ADD COLUMN "origin" jsonb;