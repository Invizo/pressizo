/** Longer values are cut by an autosave; a caller that should hear about it checks these first. */
export const FIELD_LIMITS = {
  title: 300,
  slug: 80,
  description: 1000,
  cover: 300,
  coverAlt: 500,
  seoTitle: 300,
  canonicalUrl: 500,
  focusKeyword: 100,
  schemaMarkup: 20_000,
  tag: 40,
  tags: 20,
};
