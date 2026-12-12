CREATE TABLE "label_station_receipts" (
	"event_id" text PRIMARY KEY NOT NULL,
	"station_id" text NOT NULL,
	"operator" text NOT NULL,
	"version" text NOT NULL,
	"label_id" text NOT NULL,
	"printer_id" text NOT NULL,
	"qty" integer NOT NULL,
	"printed" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "label_stations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"board_id" text NOT NULL,
	"printer_id" text NOT NULL,
	"enabled" boolean NOT NULL,
	"columns" integer NOT NULL,
	"revision" text NOT NULL,
	"refresh" integer DEFAULT 0 NOT NULL,
	"last_seen" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "label_station_outstanding" ON "label_station_receipts" USING btree ("station_id") WHERE status in ('pending', 'uncertain');