CREATE TABLE "doc_row_links" (
	"link" text NOT NULL,
	"a" uuid NOT NULL,
	"b" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_row_links_link_a_b_pk" PRIMARY KEY("link","a","b")
);
--> statement-breakpoint
CREATE TABLE "doc_tables" (
	"doc_id" uuid PRIMARY KEY NOT NULL,
	"in_text" boolean DEFAULT false NOT NULL,
	"columns" jsonb NOT NULL,
	"views" jsonb NOT NULL,
	"removed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"calendar_column" text,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "doc_versions" ADD COLUMN "values" jsonb;--> statement-breakpoint
ALTER TABLE "docs" ADD COLUMN "table_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "docs" ADD COLUMN "table_id" uuid;--> statement-breakpoint
ALTER TABLE "docs" ADD COLUMN "values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "doc_row_links" ADD CONSTRAINT "doc_row_links_a_docs_id_fk" FOREIGN KEY ("a") REFERENCES "public"."docs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_row_links" ADD CONSTRAINT "doc_row_links_b_docs_id_fk" FOREIGN KEY ("b") REFERENCES "public"."docs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_tables" ADD CONSTRAINT "doc_tables_doc_id_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."docs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "doc_row_links_a_idx" ON "doc_row_links" USING btree ("a");--> statement-breakpoint
CREATE INDEX "doc_row_links_b_idx" ON "doc_row_links" USING btree ("b");--> statement-breakpoint
ALTER TABLE "docs" ADD CONSTRAINT "docs_table_id_docs_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."docs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "docs_shows_idx" ON "docs" USING gin ("table_ids");--> statement-breakpoint
CREATE INDEX "docs_table_idx" ON "docs" USING btree ("table_id","position");