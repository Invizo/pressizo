export type ShellApp = { slug: string; name: string };

const KNOWN = new Set(["gridora", "odoosync", "fraudguard", "invizoai"]);

/** The CSS colour for an app's marker square. Colour marks the app and nothing else (spec: studio-interface). */
export function markerColour(slug: string | null): string {
  return slug && KNOWN.has(slug) ? `var(--app-${slug})` : "var(--app-none)";
}

/** False for an app without a colour of its own: a row of equal grey squares would tell nobody anything. */
export const hasOwnColour = (slug: string): boolean => KNOWN.has(slug);
