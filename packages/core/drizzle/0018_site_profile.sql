ALTER TABLE "posts" ADD COLUMN "front_matter" text;--> statement-breakpoint
-- A Studio in use was written for one site. It keeps that site's layout and rules; a new one is set up on Integrations.
INSERT INTO "settings" ("key", "value")
SELECT 'site.profile', '{
  "siteUrl": "https://store.invizo.io",
  "siteBranch": "main",
  "sections": "registry",
  "singleName": null,
  "postPath": "src/content/blog/{app}/{slug}.md",
  "imagePath": "public/blog/{app}",
  "imageUrl": "/blog/{app}",
  "postUrl": "/{app}/blog/{slug}/",
  "fields": {
    "title": "title",
    "description": "description",
    "date": "date",
    "visibility": { "field": "draft", "visibleWhen": false },
    "cover": "cover",
    "coverAlt": "coverAlt",
    "tags": null,
    "seoTitle": null,
    "canonicalUrl": null
  },
  "description": { "required": true, "max": 160 },
  "keepUnknown": false
}'::jsonb
WHERE EXISTS (SELECT 1 FROM "repo_connection") OR EXISTS (SELECT 1 FROM "posts")
ON CONFLICT ("key") DO NOTHING;
