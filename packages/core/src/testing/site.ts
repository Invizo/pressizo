import type { SiteProfile } from "../site/profile";

/**
 * The site the Studio was first written for: an app registry, a folder per app and only the fields its blog schema
 * knows. The migration gives an installation in use exactly this profile, so what these tests expect is what such an
 * installation writes.
 */
export const REGISTRY_SITE: SiteProfile = {
  siteUrl: "https://store.invizo.io",
  siteBranch: "main",
  sections: "registry",
  singleName: null,
  postPath: "src/content/blog/{app}/{slug}.md",
  imagePath: "public/blog/{app}",
  imageUrl: "/blog/{app}",
  postUrl: "/{app}/blog/{slug}/",
  fields: {
    title: "title",
    description: "description",
    date: "date",
    visibility: { field: "draft", visibleWhen: false },
    cover: "cover",
    coverAlt: "coverAlt",
    tags: null,
    seoTitle: null,
    canonicalUrl: null,
  },
  description: { required: true, max: 160 },
  keepUnknown: false,
};

/** One blog without sections, with grouped cover fields, that keeps what the Studio does not know. */
export const SINGLE_SITE: SiteProfile = {
  siteUrl: "https://blog.example.com",
  siteBranch: "main",
  sections: "single",
  singleName: "Example blog",
  postPath: "content/posts/{slug}.md",
  imagePath: "static/images",
  imageUrl: "/images",
  postUrl: "/posts/{slug}/",
  fields: {
    title: "title",
    description: "summary",
    date: "date",
    visibility: { field: "draft", visibleWhen: false },
    cover: "cover.image",
    coverAlt: "cover.alt",
    tags: "tags",
    seoTitle: null,
    canonicalUrl: null,
  },
  description: { required: false, max: null },
  keepUnknown: true,
};

/** Sections that are folders, without a registry, on a site that says `published` instead of `draft`. */
export const FOLDERS_SITE: SiteProfile = {
  siteUrl: "https://docs.example.com",
  siteBranch: "main",
  sections: "folders",
  singleName: null,
  postPath: "content/{app}/{slug}.md",
  imagePath: "public/img/{app}",
  imageUrl: "/img/{app}",
  postUrl: "/{app}/{slug}/",
  fields: {
    title: "title",
    description: "description",
    date: "date",
    visibility: { field: "published", visibleWhen: true },
    cover: "image",
    coverAlt: "imageAlt",
    tags: null,
    seoTitle: null,
    canonicalUrl: null,
  },
  description: { required: false, max: null },
  keepUnknown: true,
};
