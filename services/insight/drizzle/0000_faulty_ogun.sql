CREATE SCHEMA IF NOT EXISTS "insight";
--> statement-breakpoint
CREATE TABLE "insight"."overviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"scope" text NOT NULL,
	"show_id" uuid NOT NULL,
	"season" integer,
	"episode" integer,
	"through_season" integer NOT NULL,
	"through_episode" integer NOT NULL,
	"version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_posts" integer NOT NULL,
	"total_posts" integer NOT NULL,
	"input_reviews" integer NOT NULL,
	"citation_validity" real NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT 0 NOT NULL,
	"generated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight"."processed_events" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight"."scopes" (
	"key" text PRIMARY KEY NOT NULL,
	"show_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"season" integer,
	"episode" integer,
	"through_season" integer,
	"total_inputs" integer DEFAULT 0 NOT NULL,
	"new_inputs" integer DEFAULT 0 NOT NULL,
	"last_input_count" integer DEFAULT 0 NOT NULL,
	"last_generated_at" timestamp with time zone,
	"queued_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "overviews_key_version_key" ON "insight"."overviews" USING btree ("key","version");--> statement-breakpoint
CREATE INDEX "overviews_show_idx" ON "insight"."overviews" USING btree ("show_id");--> statement-breakpoint
CREATE INDEX "scopes_show_idx" ON "insight"."scopes" USING btree ("show_id","scope");