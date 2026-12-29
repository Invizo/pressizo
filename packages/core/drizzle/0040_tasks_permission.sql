UPDATE "roles" SET "permissions" = array_append("permissions", 'marketing.tasks'), "updated_at" = now() WHERE "built_in_key" IN ('owner', 'admin', 'editor', 'writer', 'social_manager') AND NOT ('marketing.tasks' = ANY("permissions"));--> statement-breakpoint
UPDATE "members" SET "calendar_hides" = array_append("calendar_hides", 'tasks') WHERE NOT ('tasks' = ANY("calendar_hides"));
