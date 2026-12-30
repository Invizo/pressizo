ALTER TABLE "ai_keys" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'ai.connect'), "updated_at" = now() WHERE "built_in_key" IN ('owner', 'admin') AND NOT ('ai.connect' = ANY("permissions"));--> statement-breakpoint
UPDATE "ai_keys" SET "shared" = true WHERE "member_id" IN (SELECT "members"."id" FROM "members" INNER JOIN "roles" ON "roles"."id" = "members"."role_id" WHERE "roles"."built_in_key" = 'owner' AND "members"."status" = 'active');
