UPDATE "ai_connections" SET "checked_at" = "created_at" WHERE "checked_at" IS NULL;--> statement-breakpoint
ALTER TABLE "ai_connections" ALTER COLUMN "checked_at" SET NOT NULL;
