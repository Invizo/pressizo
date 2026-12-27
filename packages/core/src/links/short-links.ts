import { randomInt } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { shortLinkClicks, shortLinks } from "../db/schema";
import { isPublicHttps } from "../net/public-address";

/** Without 0, O, 1, l and I, so a code read aloud or typed from a picture is not mistaken. */
const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const CODE_LENGTH = 7;
const CODE = new RegExp(`^[${LETTERS}]{${CODE_LENGTH}}$`);
const HOUR_MS = 3600_000;

const newCode = () => Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");
const base = (appUrl: string) => `${appUrl.replace(/\/+$/, "")}/l/`;

/** Short links lead through this Studio, so readers must be able to reach its address. */
export const shortLinksWork = (appUrl: string): boolean => isPublicHttps(appUrl);

/**
 * The short address for one web address of one delivery. Asking again gives the same one, so a retry sends the same
 * text and the clicks stay together. Gives `target` back when the Studio's own address is not public, or when it is no
 * http(s) address or already a short link.
 */
export async function shortUrlFor(
  db: Db,
  appUrl: string,
  deliveryId: string,
  target: string,
): Promise<string> {
  if (!shortLinksWork(appUrl) || !/^https?:\/\//i.test(target) || target.startsWith(base(appUrl)))
    return target;
  for (let attempt = 0; attempt < 5; attempt++) {
    // Gives nothing back when the link exists already, and in the rare case that the code is taken.
    const [made] = await db
      .insert(shortLinks)
      .values({ code: newCode(), target, deliveryId })
      .onConflictDoNothing()
      .returning({ code: shortLinks.code });
    if (made) return base(appUrl) + made.code;
    const [kept] = await db
      .select({ code: shortLinks.code })
      .from(shortLinks)
      .where(and(eq(shortLinks.deliveryId, deliveryId), eq(shortLinks.target, target)));
    if (kept) return base(appUrl) + kept.code;
  }
  throw new Error("No free code for a short link was found.");
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/gi;

/** Replaces every web address in a text. Punctuation that ends the sentence stays outside the address. */
export async function replaceUrls(text: string, replace: (url: string) => Promise<string>): Promise<string> {
  let out = "";
  let from = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    let url = match[0].replace(/[.,;:!?'\]}]+$/, "");
    while (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1).replace(/[.,;:!?'\]}]+$/, "");
    out += text.slice(from, match.index) + (await replace(url));
    from = match.index + url.length;
  }
  return out + text.slice(from);
}

/** Where a code leads, or null when there is no such link. */
export async function shortLinkTarget(db: Db, code: string): Promise<{ id: string; target: string } | null> {
  if (!CODE.test(code)) return null;
  const [link] = await db
    .select({ id: shortLinks.id, target: shortLinks.target })
    .from(shortLinks)
    .where(eq(shortLinks.code, code));
  return link ?? null;
}

/** Adds one click to the current hour. Nothing about the visitor is stored. */
export async function countClick(db: Db, linkId: string, now: Date): Promise<void> {
  await db
    .insert(shortLinkClicks)
    .values({ linkId, at: new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS), clicks: 1 })
    .onConflictDoUpdate({
      target: [shortLinkClicks.linkId, shortLinkClicks.at],
      set: { clicks: sql`${shortLinkClicks.clicks} + 1` },
    });
}

/** Programs that open links to draw a preview or to index them. A network does this for every post. */
const PROGRAM =
  /bot\b|bot\/|crawl|spider|preview|facebookexternalhit|facebookcatalog|meta-external|whatsapp|embedly|slack|curl\/|wget\/|python-|go-http-client|okhttp|axios|node-fetch|headless|cardyb|bluesky/i;

/** A person's browser names itself; no name, or the name of a known program, is not counted as a click. */
export const isPersonsBrowser = (userAgent: string | null): boolean =>
  !!userAgent?.trim() && !PROGRAM.test(userAgent);

/** Clicks per delivery. A delivery that sent no short link is absent, which is not the same as 0 clicks. */
export async function clicksOf(db: Db, deliveryIds: string[]): Promise<Map<string, number>> {
  if (deliveryIds.length === 0) return new Map();
  const rows = await db
    .select({
      deliveryId: shortLinks.deliveryId,
      clicks: sql<number>`coalesce(sum(${shortLinkClicks.clicks}), 0)::int`,
    })
    .from(shortLinks)
    .leftJoin(shortLinkClicks, eq(shortLinkClicks.linkId, shortLinks.id))
    .where(inArray(shortLinks.deliveryId, deliveryIds))
    .groupBy(shortLinks.deliveryId);
  return new Map(rows.map((r) => [r.deliveryId!, r.clicks]));
}
