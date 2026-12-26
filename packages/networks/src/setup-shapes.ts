/** One stored set of developer app values. Facebook and Instagram share `meta`. */
export type SetupGroup = "x" | "linkedin" | "meta" | "threads" | "google";

/** The two values every network developer app has. Both live inside the sealed row, never in plain columns. */
export type StoredValues = {
  clientId: string;
  clientSecret: string;
  /** LinkedIn only: what the developer app can do. */
  access?: string;
};

/**
 * The two kinds of LinkedIn developer app. `profile` has Sign In with LinkedIn and Share on LinkedIn; `pages` has the
 * Community Management API, which a new app cannot combine with any other product.
 */
export const LINKEDIN_ACCESS = ["profile", "pages"] as const;
export type LinkedInApp = (typeof LINKEDIN_ACCESS)[number];
