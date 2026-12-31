ALTER TABLE "posts" ADD COLUMN "schema_markup" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "show_contents" boolean DEFAULT false NOT NULL;