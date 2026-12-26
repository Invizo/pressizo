CREATE TABLE "post_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"sha" text,
	"text" text,
	"change_id" text NOT NULL,
	"message" text NOT NULL,
	"author_name" text DEFAULT '' NOT NULL,
	"author_email" text,
	"taken_over" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "post_versions_path_idx" ON "post_versions" USING btree ("path","id");--> statement-breakpoint
CREATE INDEX "post_versions_change_idx" ON "post_versions" USING btree ("change_id");