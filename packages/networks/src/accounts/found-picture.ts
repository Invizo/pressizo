import { squarePicture } from "@studio/core/media/square-picture";
import { sniffFile } from "@studio/core/media/sniff";
import { readLimited } from "@studio/core/net/body";
import { getAccountView } from "./accounts";
import { loadPending, type Session } from "./connect";
import type { Scope } from "./context";
import type { AccountDeps, Fetch } from "./types";

export const PICTURE_LIMIT = 5 * 1024 * 1024;
const SIZE = 96;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 2;
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** Where the networks keep profile pictures. The Studio asks nowhere else, whatever address a network's answer holds. */
const HOSTS = [
  "fbcdn.net",
  "fbsbx.com",
  "cdninstagram.com",
  "twimg.com",
  "licdn.com",
  "bsky.app",
  "ggpht.com",
  "googleusercontent.com",
];

function pictureAddress(address: string, base?: string): URL | null {
  if (!URL.canParse(address, base)) return null;
  const url = new URL(address, base);
  const known = HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  return url.protocol === "https:" && !url.port && known ? url : null;
}

/** A network's picture, small, or null. The Studio fetches it, so the browser loads nothing from a network. */
async function fetchPicture(deps: AccountDeps, address: string | null | undefined): Promise<Buffer | null> {
  const url = address ? pictureAddress(address) : null;
  if (!url) return null;
  try {
    const input = await download(deps.fetch ?? fetch, url);
    const type = input && (await sniffFile(input));
    return type && TYPES.includes(type.mime) ? await squarePicture(input, SIZE) : null;
  } catch {
    // The page shows the first letters instead; a missing picture must not stand in anybody's way.
    return null;
  }
}

/** The picture of an account a sign-in just found. Only the browser session that signed in gets it. */
export async function foundPicture(
  deps: AccountDeps,
  id: string,
  who: Session,
  externalId: string,
): Promise<Buffer | null> {
  const found = await loadPending(deps, id, who);
  return fetchPicture(deps, found?.targets.find((t) => t.externalId === externalId)?.pictureUrl);
}

/** The picture of a connected account, for a member who may see that account. */
export async function accountPicture(deps: AccountDeps, scope: Scope, id: string): Promise<Buffer | null> {
  return fetchPicture(deps, (await getAccountView(deps, scope, id))?.pictureUrl);
}

async function download(get: Fetch, from: URL): Promise<Buffer | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url: URL | null = from;
  for (let hop = 0; url && hop <= MAX_REDIRECTS; hop++) {
    const response: Response = await get(url, { redirect: "manual", signal });
    if (response.ok) return readLimited(response, PICTURE_LIMIT);
    await response.body?.cancel();
    const next = response.headers.get("location");
    url = response.status >= 300 && response.status < 400 && next ? pictureAddress(next, url.href) : null;
  }
  return null;
}
