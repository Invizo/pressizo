import type { SiteProfile } from "./profile";

export type PresetId = "astro" | "hugo";

type Preset = { id: PresetId; label: string; profile: Omit<SiteProfile, "siteUrl" | "siteBranch"> };

const common = { sections: "single", singleName: "Blog", keepUnknown: true } as const;

/** Where two common site builders keep a blog. A start for the form on Integrations, not a promise: sites differ. */
export const SITE_PRESETS: readonly Preset[] = [
  {
    id: "astro",
    label: "Astro",
    profile: {
      ...common,
      postPath: "src/content/blog/{slug}.md",
      imagePath: "public/images",
      imageUrl: "/images",
      postUrl: "/blog/{slug}/",
      fields: {
        title: "title",
        description: "description",
        date: "pubDate",
        visibility: { field: "draft", visibleWhen: false },
        cover: null,
        coverAlt: null,
        tags: null,
        seoTitle: null,
        canonicalUrl: null,
      },
      description: { required: true, max: null },
    },
  },
  {
    id: "hugo",
    label: "Hugo",
    profile: {
      ...common,
      postPath: "content/posts/{slug}.md",
      imagePath: "static/images",
      imageUrl: "/images",
      postUrl: "/posts/{slug}/",
      fields: {
        title: "title",
        description: "description",
        date: "date",
        visibility: { field: "draft", visibleWhen: false },
        cover: null,
        coverAlt: null,
        tags: "tags",
        seoTitle: null,
        canonicalUrl: null,
      },
      description: { required: false, max: null },
    },
  },
];
