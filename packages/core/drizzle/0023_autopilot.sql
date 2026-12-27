CREATE TABLE "autopilot_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_slug" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"all_ideas" boolean DEFAULT true NOT NULL,
	"account_ids" uuid[] NOT NULL,
	"skill_id" uuid,
	"member_id" uuid,
	"provider" text NOT NULL,
	"lead_days" integer DEFAULT 2 NOT NULL,
	"direct" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autopilot_rules_app_key" UNIQUE NULLS NOT DISTINCT("app_slug"),
	CONSTRAINT "autopilot_rules_lead_days" CHECK ("autopilot_rules"."lead_days" between 1 and 14)
);
--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "autopilot" boolean;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "autopilot_state" text;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "autopilot_error" text;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "autopilot_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "autopilot_rules" ADD CONSTRAINT "autopilot_rules_app_slug_apps_slug_fk" FOREIGN KEY ("app_slug") REFERENCES "public"."apps"("slug") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_rules" ADD CONSTRAINT "autopilot_rules_skill_id_writing_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."writing_skills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopilot_rules" ADD CONSTRAINT "autopilot_rules_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_updated_by_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;