CREATE TYPE "public"."comment_status" AS ENUM('waiting', 'sending', 'published', 'failed');--> statement-breakpoint
CREATE TABLE "short_link_clicks" (
	"link_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "short_link_clicks_link_id_at_pk" PRIMARY KEY("link_id","at")
);
--> statement-breakpoint
CREATE TABLE "short_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"target" text NOT NULL,
	"delivery_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "short_links_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "social_deliveries" ADD COLUMN "comment_status" "comment_status";--> statement-breakpoint
ALTER TABLE "social_deliveries" ADD COLUMN "comment_attempt_id" uuid;--> statement-breakpoint
ALTER TABLE "social_deliveries" ADD COLUMN "comment_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_deliveries" ADD COLUMN "comment_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_deliveries" ADD COLUMN "comment_remote_id" text;--> statement-breakpoint
ALTER TABLE "social_deliveries" ADD COLUMN "comment_error" text;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "first_comment" text;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "short_links" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "short_link_clicks" ADD CONSTRAINT "short_link_clicks_link_id_short_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."short_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_delivery_id_social_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."social_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "short_links_delivery_target_key" ON "short_links" USING btree ("delivery_id","target");--> statement-breakpoint
CREATE INDEX "social_deliveries_comment_idx" ON "social_deliveries" USING btree ("comment_status","comment_at");