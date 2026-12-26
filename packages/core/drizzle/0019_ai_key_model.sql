ALTER TABLE "ai_keys" ADD COLUMN "model" text;--> statement-breakpoint
-- Everyone starts with the model an Owner had picked for their provider. The settings stay for the version before.
UPDATE "ai_keys" SET "model" = "settings"."value" #>> '{}' FROM "settings"
WHERE "settings"."key" = CASE "ai_keys"."provider" WHEN 'openai' THEN 'ai.model' ELSE 'ai.model.' || "ai_keys"."provider" END;
