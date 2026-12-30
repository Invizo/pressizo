ALTER TABLE "members" ADD COLUMN "bio" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "content_updated_at" timestamp with time zone;--> statement-breakpoint
UPDATE "posts" SET "content_updated_at" = "saved"."at" FROM (
	SELECT "p"."id", max("s"."at") AS "at" FROM "posts" "p"
	JOIN "activity_log" "s" ON "s"."target_id" = "p"."id"::text AND "s"."action" = 'post.saved' AND "s"."details"->>'unchanged' = 'false'
	WHERE "p"."status" = 'visible' AND "s"."id" > coalesce((SELECT max("v"."id") FROM "activity_log" "v" WHERE "v"."target_id" = "p"."id"::text AND "v"."action" = 'post.made_visible'), 0)
	GROUP BY "p"."id"
) "saved" WHERE "posts"."id" = "saved"."id";
