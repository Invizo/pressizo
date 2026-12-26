CREATE TABLE "ai_keys" (
	"member_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"credential_enc" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_keys_member_id_provider_pk" PRIMARY KEY("member_id","provider")
);
--> statement-breakpoint
ALTER TABLE "ai_keys" ADD CONSTRAINT "ai_keys_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "ai_keys" ("member_id", "provider", "credential_enc", "checked_at", "chosen_at", "created_at", "updated_at")
SELECT "member_id", 'openai', "credential_enc", "checked_at", "updated_at", "created_at", "updated_at" FROM "ai_connections";
