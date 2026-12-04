CREATE SCHEMA IF NOT EXISTS "journal";
--> statement-breakpoint
CREATE TABLE "journal"."activities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"verb" text NOT NULL,
	"show_id" uuid,
	"episode_id" uuid,
	"season" integer,
	"episode" integer,
	"rating" integer,
	"excerpt" text,
	"target_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal"."follows" (
	"follower_id" uuid NOT NULL,
	"followee_id" uuid NOT NULL,
	CONSTRAINT "follows_follower_id_followee_id_pk" PRIMARY KEY("follower_id","followee_id")
);
--> statement-breakpoint
CREATE TABLE "journal"."logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"season" integer NOT NULL,
	"episode" integer NOT NULL,
	"watched_on" date NOT NULL,
	"rating" integer,
	"liked" boolean DEFAULT false NOT NULL,
	"rewatch" boolean DEFAULT false NOT NULL,
	"review" text,
	"review_has_spoilers" boolean DEFAULT false NOT NULL,
	"runtime" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal"."processed_events" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal"."progress" (
	"user_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"season" integer NOT NULL,
	"episode" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "progress_user_id_show_id_pk" PRIMARY KEY("user_id","show_id")
);
--> statement-breakpoint
CREATE INDEX "activities_actor_idx" ON "journal"."activities" USING btree ("actor_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "activities_target_idx" ON "journal"."activities" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "logs_user_watched_idx" ON "journal"."logs" USING btree ("user_id","watched_on" DESC NULLS LAST,"created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "logs_user_episode_idx" ON "journal"."logs" USING btree ("user_id","episode_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "logs_reviews_idx" ON "journal"."logs" USING btree ("show_id","season","episode","created_at" DESC NULLS LAST) WHERE "journal"."logs"."review" is not null;