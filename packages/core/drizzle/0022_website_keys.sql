CREATE TABLE "website_key_counts" (
	"key_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"answered" integer DEFAULT 0 NOT NULL,
	"refused" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "website_key_counts_key_id_at_pk" PRIMARY KEY("key_id","at")
);
--> statement-breakpoint
CREATE TABLE "website_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"app_slug" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_four" text NOT NULL,
	"per_minute" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "website_key_counts" ADD CONSTRAINT "website_key_counts_key_id_website_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."website_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_keys" ADD CONSTRAINT "website_keys_app_slug_apps_slug_fk" FOREIGN KEY ("app_slug") REFERENCES "public"."apps"("slug") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_keys" ADD CONSTRAINT "website_keys_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_key_counts_at_idx" ON "website_key_counts" USING btree ("at");--> statement-breakpoint
CREATE INDEX "website_keys_app_idx" ON "website_keys" USING btree ("app_slug");