CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "catalog";
--> statement-breakpoint
CREATE TABLE "catalog"."episodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"show_id" uuid NOT NULL,
	"tvmaze_id" integer NOT NULL,
	"season" integer NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"airdate" date,
	"airstamp" timestamp with time zone,
	"runtime" integer,
	"summary" text,
	"still_url" text,
	"rating_sum" integer DEFAULT 0 NOT NULL,
	"rating_count" integer DEFAULT 0 NOT NULL,
	"histogram" integer[] DEFAULT '{0,0,0,0,0,0,0,0,0,0}'::int[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."processed_events" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."shows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tvmaze_id" integer NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"network" text,
	"premiered" date,
	"status" text NOT NULL,
	"genres" text[] DEFAULT '{}'::text[] NOT NULL,
	"summary" text,
	"poster_url" text,
	"backdrop_url" text,
	"runtime" integer,
	"official_site" text,
	"weight" integer DEFAULT 0 NOT NULL,
	"rating_sum" integer DEFAULT 0 NOT NULL,
	"rating_count" integer DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog"."episodes" ADD CONSTRAINT "episodes_show_id_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "catalog"."shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "episodes_tvmaze_key" ON "catalog"."episodes" USING btree ("tvmaze_id");--> statement-breakpoint
CREATE UNIQUE INDEX "episodes_position_key" ON "catalog"."episodes" USING btree ("show_id","season","number");--> statement-breakpoint
CREATE INDEX "episodes_airstamp_idx" ON "catalog"."episodes" USING btree ("airstamp");--> statement-breakpoint
CREATE UNIQUE INDEX "shows_tvmaze_key" ON "catalog"."shows" USING btree ("tvmaze_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shows_slug_key" ON "catalog"."shows" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "shows_name_trgm" ON "catalog"."shows" USING gin (lower("name") gin_trgm_ops);