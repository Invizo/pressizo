import { MEDIA_LIMITS, type NetworkId } from "../media-limits";
import { codePointLength, graphemeLength, threadsLength, withLink, xLength } from "./counting";
import type { NetworkLimits } from "./types";

const plain = (max: number, note: string, linked: boolean) => ({
  max,
  count: (text: string, link?: string | null) => codePointLength(linked ? withLink(text, link) : text),
  note,
});

export const NETWORK_LIMITS: Record<NetworkId, NetworkLimits> = {
  x: {
    text: {
      max: 280,
      count: (text, link) => xLength(text, link),
      note: "280 characters; every link counts 23, and emoji and many non-Latin characters count 2",
    },
    media: MEDIA_LIMITS.x,
    comment: { max: 280, count: (text) => xLength(text) },
  },
  linkedin: {
    text: plain(3000, "3,000 characters", true),
    media: MEDIA_LIMITS.linkedin,
    comment: { max: 1250, count: codePointLength },
  },
  bluesky: {
    text: {
      max: 300,
      count: (text, link) => graphemeLength(withLink(text, link)),
      note: "300 characters as people see them; an emoji counts once",
    },
    media: MEDIA_LIMITS.bluesky,
    comment: { max: 300, count: graphemeLength },
  },
  facebook: {
    text: plain(63206, "63,206 characters", false),
    media: MEDIA_LIMITS.facebook,
    comment: { max: 8000, count: codePointLength },
  },
  instagram: {
    text: plain(2200, "2,200 characters, at most 30 hashtags", false),
    media: MEDIA_LIMITS.instagram,
    comment: { max: 2200, count: codePointLength },
  },
  threads: {
    text: {
      max: 500,
      count: (text, link) => threadsLength(link ? withLink(text, link) : text),
      note: "500 characters; an emoji counts as its size in bytes",
    },
    media: MEDIA_LIMITS.threads,
    comment: { max: 500, count: threadsLength },
  },
  youtube: {
    text: plain(5000, "Description up to 5,000 characters", false),
    title: { max: 100 },
    description: { max: 5000 },
    media: MEDIA_LIMITS.youtube,
    comment: { max: 10_000, count: codePointLength },
  },
};

/** The shortest text limit of the chosen networks, so one text fits all of them. */
export const textLimit = (networks: readonly NetworkId[]): number | undefined =>
  networks.length > 0 ? Math.min(...networks.map((n) => NETWORK_LIMITS[n].text.max)) : undefined;
