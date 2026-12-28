import { cleanLink, type Variant, type Variants } from "@studio/networks/publishing/compose";
import type { NetworkId } from "@studio/networks/media-limits";

/** The post as the page holds it. `null` for the link or the comment means that its field is not open. */
export type Draft = {
  accountIds: string[];
  mainText: string;
  link: string | null;
  firstComment: string | null;
  shortLinks: boolean;
  mediaIds: string[];
  variants: Variants;
  /** The shared text that a network's own version was started from. For this page only, it is not stored. */
  startedFrom: Partial<Record<NetworkId, string>>;
};

export type DraftBody = {
  mainText: string;
  link: string | null;
  mediaIds: string[];
  variants: Variants;
  accountIds: string[];
  firstComment: string | null;
  shortLinks: boolean;
};

/** The link as it will be sent, or "" while there is none or it is not a web address yet. */
export function linkOf(draft: Draft): string {
  const link = (draft.link ?? "").trim();
  return link && /^https?:\/\/\S+$/i.test(link) && cleanLink(link).ok ? link : "";
}
export const linkIsBad = (draft: Draft): boolean => !!draft.link?.trim() && !linkOf(draft);

const hasOwnText = (v: Variant | undefined): boolean =>
  !!v?.text?.trim() || !!v?.thread?.some((p) => p.trim());

/** Nothing to send yet: no words and no files. */
export const isEmpty = (draft: Draft): boolean =>
  !draft.mainText.trim() && draft.mediaIds.length === 0 && !Object.values(draft.variants).some(hasOwnText);

/** Worth storing. A chosen account or a YouTube setting alone is not: that would fill the drafts with nothing. */
export const isWorthKeeping = (draft: Draft): boolean =>
  !isEmpty(draft) || linkOf(draft) !== "" || !!draft.firstComment?.trim();

export const bodyOf = (draft: Draft, shortLinksWork: boolean): DraftBody => ({
  mainText: draft.mainText,
  link: linkOf(draft) || null,
  mediaIds: draft.mediaIds,
  variants: draft.variants,
  accountIds: draft.accountIds,
  firstComment: draft.firstComment?.trim() || null,
  shortLinks: draft.shortLinks && shortLinksWork,
});

export const withVariant = (draft: Draft, network: NetworkId, patch: Partial<Variant>): Draft => {
  const next: Variant = { ...draft.variants[network], ...patch };
  for (const key of Object.keys(next) as (keyof Variant)[]) if (next[key] === undefined) delete next[key];
  return { ...draft, variants: { ...draft.variants, [network]: next } };
};

/** Words for one network. The same words as the shared text are no version of their own. */
export function withText(draft: Draft, network: NetworkId, text: string): Draft {
  const { [network]: from, ...others } = draft.startedFrom;
  if (text === draft.mainText)
    return { ...withVariant(draft, network, { text: undefined }), startedFrom: others };
  return {
    ...withVariant(draft, network, { text }),
    startedFrom: { ...others, [network]: from ?? draft.mainText },
  };
}

/** The files of the post without one of them, also where a network leaves it out. */
export function withoutFile(draft: Draft, id: string): Draft {
  const variants: Variants = {};
  for (const [network, v] of Object.entries(draft.variants) as [NetworkId, Variant][]) {
    const leaveOut = v.leaveOut?.filter((f) => f !== id);
    const { leaveOut: _gone, ...rest } = v;
    variants[network] = leaveOut?.length ? { ...rest, leaveOut } : rest;
  }
  return { ...draft, variants, mediaIds: draft.mediaIds.filter((m) => m !== id) };
}

/** The files of the post in this order; one that is not named any more is also forgotten where it was left out. */
export const withFiles = (draft: Draft, ids: string[]): Draft => ({
  ...draft.mediaIds.filter((id) => !ids.includes(id)).reduce(withoutFile, draft),
  mediaIds: ids,
});

export function moved<T>(list: readonly T[], item: T, to: number): T[] {
  const rest = list.filter((x) => x !== item);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, item);
  return rest;
}
