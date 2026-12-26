CREATE TYPE "public"."github_installation_status" AS ENUM('pending', 'approved');--> statement-breakpoint
CREATE TABLE "github_installations" (
	"installation_id" text PRIMARY KEY NOT NULL,
	"account_login" text NOT NULL,
	"account_type" text,
	"status" "github_installation_status" DEFAULT 'pending' NOT NULL,
	"suspended_at" timestamp with time zone,
	"added_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_added_by_members_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_installations" ADD CONSTRAINT "github_installations_approved_by_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- A repository connected before approvals existed keeps working: an Owner or Admin chose that repository by name, and
-- until now the App could be installed only on the account that created it.
INSERT INTO "github_installations" ("installation_id", "account_login", "status", "approved_at")
SELECT "installation_id", "owner", 'approved', now() FROM "repo_connection" WHERE "status" <> 'disconnected'
ON CONFLICT DO NOTHING;
