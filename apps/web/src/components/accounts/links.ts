import { accountsText as t } from "../../lib/accounts-text";
import type { AppChoice } from "./accounts-manager";

/** What an account posts for: apps, the whole company, or both. */
export type Links = { apps: string[]; company: boolean };

/** One tick column. `key` is the app's slug, or COMPANY. */
export type Column = {
  key: string;
  name: string;
  /** The name inside a sentence: "Example now posts for the whole company." */
  inSentence: string;
  /** Social posting is switched off for this app, but an account is still linked to it. */
  off: boolean;
};

export const COMPANY = "*company";

export function columnsFor(apps: AppChoice[], canCompany: boolean): Column[] {
  const columns = apps.map((a) => ({ key: a.slug, name: a.name, inSentence: a.name, off: !!a.off }));
  return canCompany
    ? [...columns, { key: COMPANY, name: t.company, inSentence: t.companyInSentence, off: false }]
    : columns;
}

export const hasLink = (links: Links, key: string) =>
  key === COMPANY ? links.company : links.apps.includes(key);

export const isEmpty = (links: Links) => links.apps.length === 0 && !links.company;

/** The links with each of the keys turned round. */
export const flip = (links: Links, keys: string[]): Links =>
  keys.reduce<Links>(
    (now, key) =>
      key === COMPANY
        ? { ...now, company: !now.company }
        : { ...now, apps: hasLink(now, key) ? now.apps.filter((a) => a !== key) : [...now.apps, key] },
    links,
  );

/** The keys whose tick differs between the two. */
export const differences = (a: Links, b: Links): string[] => [
  ...[...new Set([...a.apps, ...b.apps])].filter((key) => hasLink(a, key) !== hasLink(b, key)),
  ...(a.company === b.company ? [] : [COMPANY]),
];

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The app an account is named after, for example the page "Gridora" or the handle "gridora.app". */
export const ownApp = (accountName: string, apps: AppChoice[]): string[] => {
  const own = apps.find((a) => !a.off && plain(a.name) && plain(accountName).startsWith(plain(a.name)));
  return own ? [own.slug] : [];
};

/** The apps an account can be linked to. The others only keep the links they have. */
export const usable = (apps: AppChoice[]) => apps.filter((a) => !a.off);

/**
 * What a found account posts for without asking: what it posted for already, else the app it is named after, else the
 * whole company. Empty when only the member can say: they may not choose the company and work on several apps.
 */
export function startLinks(
  target: { name: string; links: Links | null },
  apps: AppChoice[],
  canCompany: boolean,
): Links {
  if (target.links && !isEmpty(target.links)) return target.links;
  const own = ownApp(target.name, apps);
  if (own.length > 0) return { apps: own, company: false };
  if (canCompany) return { apps: [], company: true };
  const only = usable(apps);
  return { apps: only.length === 1 ? [only[0]!.slug] : [], company: false };
}
