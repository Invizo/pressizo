ALTER TABLE "roles" ADD COLUMN "app_scope" text[];--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'ai.use'), "updated_at" = now() WHERE "built_in_key" IN ('owner', 'admin', 'editor', 'writer', 'social_manager') AND NOT ('ai.use' = ANY("permissions"));--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'workspace.setup'), "updated_at" = now() WHERE "built_in_key" = 'owner' AND NOT ('workspace.setup' = ANY("permissions"));
