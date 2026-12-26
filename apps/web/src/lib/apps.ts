export type ShellApp = { slug: string; name: string };

const KNOWN = new Set(["gridora", "odoosync", "fraudguard", "invizoai"]);

/** The CSS colour for an app's marker square. Colour marks the app and nothing else (spec: studio-interface). */
export function markerColour(slug: string | null): string {
  return slug && KNOWN.has(slug) ? `var(--app-${slug})` : "var(--app-none)";
}
