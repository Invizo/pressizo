/**
 * What each network accepts for pictures and video. This is the one table the composer's media
 * checks read, and the adapters in task group 14 expose it as `limits.media`.
 * Numbers are from each network's current developer documentation (see docs/network-apis.md);
 * where a network has several tiers, the limit for an ordinary account posting through the API is used.
 */

export const NETWORK_IDS = [
  "x",
  "linkedin",
  "bluesky",
  "facebook",
  "instagram",
  "threads",
  "youtube",
] as const;
export type NetworkId = (typeof NETWORK_IDS)[number];

/** Left out of the Accounts page and the Calendar filter for now (decision 205). Remove an id here to offer it again. */
const HIDDEN_NETWORK_IDS: readonly NetworkId[] = ["bluesky", "threads"];
export const OFFERED_NETWORK_IDS = NETWORK_IDS.filter((id) => !HIDDEN_NETWORK_IDS.includes(id));

export const NETWORK_NAMES: Record<NetworkId, string> = {
  x: "X",
  linkedin: "LinkedIn",
  bluesky: "Bluesky",
  facebook: "Facebook",
  instagram: "Instagram",
  threads: "Threads",
  youtube: "YouTube",
};

type Range = { min?: number; max?: number };

export type ImageRules = {
  mimeTypes: readonly string[];
  maxBytes: number;
  /** Largest allowed size for an animated GIF, when different from other images. */
  maxGifBytes?: number;
  maxPerPost: number;
  /** Width divided by height. */
  aspectRatio?: Range;
  /** Shown to people as the limit, for example "4:5 to 1.91:1". */
  aspectRatioLabel?: string;
  minWidth?: number;
  maxWidth?: number;
};

export type VideoRules = {
  mimeTypes: readonly string[];
  maxBytes: number;
  maxSeconds: number;
  minSeconds?: number;
  maxPerPost: number;
  aspectRatio?: Range;
  aspectRatioLabel?: string;
};

export type NetworkMediaLimits = {
  /** null means the network does not take that kind of file in a post. */
  image: ImageRules | null;
  video: VideoRules | null;
  /** Total files in one post, images and video together. */
  maxFiles: number;
  /** Whether pictures and a video can be in the same post. */
  mixed: boolean;
  /** The network will not publish a post without a picture or video. */
  requiresMedia: boolean;
};

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const MEDIA_LIMITS: Record<NetworkId, NetworkMediaLimits> = {
  x: {
    image: {
      mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      maxBytes: 5 * MB,
      maxGifBytes: 15 * MB,
      maxPerPost: 4,
    },
    video: {
      mimeTypes: ["video/mp4"],
      maxBytes: 512 * MB,
      maxSeconds: 20 * 60,
      minSeconds: 1,
      maxPerPost: 1,
      aspectRatio: { min: 1 / 3, max: 3 },
      aspectRatioLabel: "1:3 to 3:1",
    },
    maxFiles: 4,
    mixed: false,
    requiresMedia: false,
  },
  linkedin: {
    image: { mimeTypes: ["image/jpeg", "image/png", "image/gif"], maxBytes: 10 * MB, maxPerPost: 9 },
    video: {
      mimeTypes: ["video/mp4"],
      maxBytes: 500 * MB,
      maxSeconds: 30 * 60,
      minSeconds: 3,
      maxPerPost: 1,
    },
    maxFiles: 9,
    mixed: false,
    requiresMedia: false,
  },
  bluesky: {
    image: {
      mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      maxBytes: 1_000_000,
      maxPerPost: 4,
    },
    video: { mimeTypes: ["video/mp4"], maxBytes: 100 * MB, maxSeconds: 180, maxPerPost: 1 },
    maxFiles: 4,
    mixed: false,
    requiresMedia: false,
  },
  facebook: {
    image: {
      mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      maxBytes: 10 * MB,
      maxPerPost: 10,
    },
    // Direct upload to /videos: under 1 GB and 20 minutes. The resumable flow needs a user token this app does not keep.
    video: { mimeTypes: ["video/mp4"], maxBytes: 1 * GB, maxSeconds: 20 * 60, maxPerPost: 1 },
    maxFiles: 10,
    mixed: false,
    requiresMedia: false,
  },
  instagram: {
    image: {
      mimeTypes: ["image/jpeg"],
      maxBytes: 8 * MB,
      maxPerPost: 20,
      aspectRatio: { min: 0.8, max: 1.91 },
      aspectRatioLabel: "4:5 to 1.91:1",
    },
    video: {
      mimeTypes: ["video/mp4"],
      maxBytes: 300 * MB,
      maxSeconds: 15 * 60,
      minSeconds: 3,
      maxPerPost: 1,
      aspectRatio: { min: 0.01, max: 10 },
      aspectRatioLabel: "up to 10:1 wide",
    },
    maxFiles: 20,
    mixed: true,
    requiresMedia: true,
  },
  threads: {
    image: {
      mimeTypes: ["image/jpeg", "image/png"],
      maxBytes: 8 * MB,
      maxPerPost: 20,
      aspectRatio: { min: 0.1, max: 10 },
      aspectRatioLabel: "up to 10:1",
    },
    video: { mimeTypes: ["video/mp4"], maxBytes: 1 * GB, maxSeconds: 5 * 60, minSeconds: 1, maxPerPost: 1 },
    maxFiles: 20,
    mixed: true,
    requiresMedia: false,
  },
  youtube: {
    image: null,
    video: { mimeTypes: ["video/mp4"], maxBytes: 256 * GB, maxSeconds: 12 * 3600, maxPerPost: 1 },
    maxFiles: 1,
    mixed: false,
    requiresMedia: true,
  },
};
