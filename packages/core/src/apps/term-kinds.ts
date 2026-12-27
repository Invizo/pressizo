export const TERM_KINDS = ["category", "tag"] as const;
export type TermKind = (typeof TERM_KINDS)[number];
export type AppTerm = { id: string; kind: TermKind; name: string };
