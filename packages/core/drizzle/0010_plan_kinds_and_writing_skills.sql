CREATE TYPE "public"."plan_kind" AS ENUM('blog', 'social', 'both');--> statement-breakpoint
CREATE TABLE "writing_skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"kind" "plan_kind" DEFAULT 'both' NOT NULL,
	"app_slug" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "kind" "plan_kind" DEFAULT 'both' NOT NULL;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "skill_id" uuid;--> statement-breakpoint
ALTER TABLE "writing_skills" ADD CONSTRAINT "writing_skills_app_slug_apps_slug_fk" FOREIGN KEY ("app_slug") REFERENCES "public"."apps"("slug") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "writing_skills" ADD CONSTRAINT "writing_skills_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_skill_id_writing_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."writing_skills"("id") ON DELETE set null ON UPDATE no action;