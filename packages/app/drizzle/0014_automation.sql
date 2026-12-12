CREATE TABLE "label_automation_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"rule_id" text NOT NULL,
	"revision" text NOT NULL,
	"name" text NOT NULL,
	"station_id" text NOT NULL,
	"destination" text NOT NULL,
	"pin" text NOT NULL,
	"tile" integer NOT NULL,
	"automatic" boolean NOT NULL,
	"source_key" text NOT NULL,
	"source_value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"event_id" text,
	CONSTRAINT "label_automation_jobs_token_unique" UNIQUE("token"),
	CONSTRAINT "label_automation_jobs_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "label_automation_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"revision" text NOT NULL,
	"spec" jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"issue" text DEFAULT '' NOT NULL,
	"state" jsonb
);
--> statement-breakpoint
CREATE INDEX "label_automation_station" ON "label_automation_jobs" USING btree ("station_id","status","created_at");--> statement-breakpoint
CREATE INDEX "label_automation_rule" ON "label_automation_jobs" USING btree ("rule_id","created_at");