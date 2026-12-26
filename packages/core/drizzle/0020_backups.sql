CREATE TYPE "public"."backup_state" AS ENUM('running', 'success', 'warning', 'failed');--> statement-breakpoint
CREATE TABLE "backup_copies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"execution_id" uuid NOT NULL,
	"storage_id" uuid,
	"storage_name" text NOT NULL,
	"ok" boolean NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger" text NOT NULL,
	"started_by" uuid,
	"started_by_name" text,
	"state" "backup_state" DEFAULT 'running' NOT NULL,
	"name" text,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"local" boolean DEFAULT false NOT NULL,
	"output" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "backup_executions_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "backup_storages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"protocol" text DEFAULT 'https' NOT NULL,
	"host" text NOT NULL,
	"port" integer,
	"path" text DEFAULT '' NOT NULL,
	"bucket" text NOT NULL,
	"region" text NOT NULL,
	"keys_enc" text NOT NULL,
	"usable" boolean DEFAULT true NOT NULL,
	"last_error" text,
	"validated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_storages_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_execution_id_backup_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."backup_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_storage_id_backup_storages_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."backup_storages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_executions" ADD CONSTRAINT "backup_executions_started_by_members_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "backup_copies_execution_storage_key" ON "backup_copies" USING btree ("execution_id","storage_id");--> statement-breakpoint
CREATE INDEX "backup_copies_storage_idx" ON "backup_copies" USING btree ("storage_id");--> statement-breakpoint
CREATE INDEX "backup_executions_started_idx" ON "backup_executions" USING btree ("started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_executions_one_running" ON "backup_executions" USING btree ("state") WHERE "backup_executions"."state" = 'running';