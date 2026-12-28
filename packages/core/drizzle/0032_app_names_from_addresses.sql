-- An app that was added with a web address as its name shows a name: "https://example.com/my-app/" becomes "My app" and
-- "https://example.com" becomes "example.com". The same rule as nameFromAddress() in src/apps/add.ts. The short name stays.
WITH "parts" AS (
  SELECT "slug",
    regexp_replace(substring("name" from '^https?://([^/?#\s]+)'), '^www\.', '') AS "host",
    btrim(regexp_replace(coalesce(substring("name" from '^https?://[^/?#\s]+/(?:[^?#\s]*/)?([^/?#\s]+)/*(?:[?#]\S*)?$'), ''), '[-_]+', ' ', 'g')) AS "last"
  FROM "apps" WHERE "name" ~ '^https?://[^/?#\s]+\S*$'
)
UPDATE "apps" SET "name" = CASE WHEN "parts"."last" = '' THEN "parts"."host" ELSE upper(left("parts"."last", 1)) || substr("parts"."last", 2) END, "updated_at" = now()
FROM "parts" WHERE "parts"."slug" = "apps"."slug";
