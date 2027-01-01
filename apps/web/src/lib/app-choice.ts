/** The cookie with the app chosen in the app switcher. The switcher writes it, the pages read it. */
export const APP_COOKIE = "studio-app";

/** The pages that show the chosen app only. The others are shared by every app or arranged by account. */
const FOLLOW = new Set([
  "/",
  "/posts",
  "/social-posts",
  "/categories",
  "/calendar",
  "/plan",
  "/tasks/projects",
  "/integrations",
  "/developers/api",
  "/developers/api/scripts",
  "/developers/mcp",
]);
export const followsApp = (pathname: string) => FOLLOW.has(pathname);

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * The app a page shows: the one its address names, else the remembered one. Empty: every app. An app the member cannot
 * reach is no choice when it was only remembered, so a removed app leaves no empty pages behind.
 */
export function appToShow(
  inAddress: string | null | undefined,
  remembered: string | undefined,
  reachable: readonly { slug: string }[],
): string {
  if (inAddress && SLUG.test(inAddress)) return inAddress;
  return remembered && reachable.some((a) => a.slug === remembered) ? remembered : "";
}
