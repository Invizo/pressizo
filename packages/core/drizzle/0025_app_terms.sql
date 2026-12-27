CREATE TYPE "public"."term_kind" AS ENUM('category', 'tag');--> statement-breakpoint
CREATE TABLE "app_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_slug" text NOT NULL,
	"kind" "term_kind" NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_terms" ADD CONSTRAINT "app_terms_app_slug_apps_slug_fk" FOREIGN KEY ("app_slug") REFERENCES "public"."apps"("slug") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_terms_name_key" ON "app_terms" USING btree ("app_slug","kind",lower("name"));