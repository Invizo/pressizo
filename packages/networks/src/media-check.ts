import { MEDIA_LIMITS, NETWORK_NAMES, type NetworkId } from "./media-limits";

/** What the check needs to know about one file. The library supplies all of it from its stored facts. */
export type MediaFacts = {
  name: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
};

export type MediaIssueCode =
  | "media_required"
  | "kind_not_supported"
  | "wrong_type"
  | "file_too_large"
  | "video_too_long"
  | "video_too_short"
  | "video_length_unknown"
  | "aspect_ratio"
  | "too_narrow"
  | "too_wide"
  | "too_many_files"
  | "mixed_media";

export type MediaIssue = {
  network: NetworkId;
  code: MediaIssueCode;
  /** The file at fault, when one file is. */
  file?: string;
  /** The limit in words, for example "2 minutes 20 seconds". */
  limit: string;
  message: string;
};

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

export function formatDuration(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return (
    [h && plural(h, "hour"), m && plural(m, "minute"), sec && plural(sec, "second")]
      .filter(Boolean)
      .join(" ") || "0 seconds"
  );
}

export function formatSize(bytes: number): string {
  const mb = bytes / 1048576;
  if (mb >= 1024) return `${Math.round((mb / 1024) * 10) / 10} GB`;
  if (mb >= 1) return `${Math.round(mb * 10) / 10} MB`;
  return `${Math.max(1, Math.floor(bytes / 1024))} KB`;
}

const typeLabel = (mime: string): string =>
  ({
    "image/jpeg": "JPEG",
    "image/png": "PNG",
    "image/webp": "WebP",
    "image/gif": "GIF",
    "video/mp4": "MP4",
  })[mime] ?? mime;

const list = (items: string[]): string =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;

/** Checks the files attached to a post against one network's limits. Returns nothing when they all fit. */
export function checkMediaForNetwork(network: NetworkId, files: readonly MediaFacts[]): MediaIssue[] {
  const rules = MEDIA_LIMITS[network];
  const name = NETWORK_NAMES[network];
  const issues: MediaIssue[] = [];
  const add = (code: MediaIssueCode, limit: string, message: string, file?: string) =>
    issues.push({ network, code, limit, message, ...(file ? { file } : {}) });

  if (files.length === 0) {
    if (rules.requiresMedia)
      add(
        "media_required",
        "1 file",
        `${name} needs at least one ${rules.image ? "image or video" : "video"} to post.`,
      );
    return issues;
  }

  const images = files.filter((f) => f.mimeType.startsWith("image/"));
  const videos = files.filter((f) => f.mimeType.startsWith("video/"));

  if (!rules.mixed && images.length > 0 && videos.length > 0) {
    add(
      "mixed_media",
      "images or one video",
      `${name} does not take images and a video in the same post. Keep one or the other.`,
    );
  }
  if (rules.image) {
    if (images.length > rules.image.maxPerPost) {
      add(
        "too_many_files",
        `${rules.image.maxPerPost} images`,
        `${name} allows up to ${rules.image.maxPerPost} images in one post. This post has ${images.length}.`,
      );
    }
  }
  if (rules.video && videos.length > rules.video.maxPerPost) {
    add(
      "too_many_files",
      `${rules.video.maxPerPost} video`,
      `${name} allows ${plural(rules.video.maxPerPost, "video")} in one post. This post has ${videos.length}.`,
    );
  }

  for (const f of images) {
    const r = rules.image;
    if (!r) {
      add("kind_not_supported", "video only", `${name} posts a video only. ${f.name} is an image.`, f.name);
      continue;
    }
    if (!r.mimeTypes.includes(f.mimeType)) {
      add(
        "wrong_type",
        list(r.mimeTypes.map(typeLabel)),
        `${name} takes ${list(r.mimeTypes.map(typeLabel))} images. ${f.name} is ${typeLabel(f.mimeType)}.`,
        f.name,
      );
      continue;
    }
    const max = f.mimeType === "image/gif" && r.maxGifBytes ? r.maxGifBytes : r.maxBytes;
    if (f.sizeBytes > max) {
      add(
        "file_too_large",
        formatSize(max),
        `${name} allows ${f.mimeType === "image/gif" && r.maxGifBytes ? "GIFs" : "images"} up to ${formatSize(max)}. ${f.name} is ${formatSize(f.sizeBytes)}.`,
        f.name,
      );
    }
    if (f.width && f.height && r.aspectRatio) {
      const ratio = f.width / f.height;
      if (
        (r.aspectRatio.min && ratio < r.aspectRatio.min) ||
        (r.aspectRatio.max && ratio > r.aspectRatio.max)
      ) {
        add(
          "aspect_ratio",
          r.aspectRatioLabel ?? "its allowed shape",
          `${name} allows images with an aspect ratio of ${r.aspectRatioLabel}. ${f.name} is ${f.width} by ${f.height} pixels.`,
          f.name,
        );
      }
    }
    if (f.width && r.minWidth && f.width < r.minWidth) {
      add(
        "too_narrow",
        `${r.minWidth} pixels wide`,
        `${name} needs images at least ${r.minWidth} pixels wide. ${f.name} is ${f.width}.`,
        f.name,
      );
    }
    if (f.width && r.maxWidth && f.width > r.maxWidth) {
      add(
        "too_wide",
        `${r.maxWidth} pixels wide`,
        `${name} shows images up to ${r.maxWidth} pixels wide. ${f.name} is ${f.width}.`,
        f.name,
      );
    }
  }

  for (const f of videos) {
    const r = rules.video;
    if (!r) {
      add("kind_not_supported", "images only", `${name} does not take video. ${f.name} is a video.`, f.name);
      continue;
    }
    if (!r.mimeTypes.includes(f.mimeType)) {
      add(
        "wrong_type",
        list(r.mimeTypes.map(typeLabel)),
        `${name} takes ${list(r.mimeTypes.map(typeLabel))} video. ${f.name} is ${typeLabel(f.mimeType)}.`,
        f.name,
      );
      continue;
    }
    if (f.sizeBytes > r.maxBytes) {
      add(
        "file_too_large",
        formatSize(r.maxBytes),
        `${name} allows videos up to ${formatSize(r.maxBytes)}. ${f.name} is ${formatSize(f.sizeBytes)}.`,
        f.name,
      );
    }
    if (f.durationSeconds === null) {
      add(
        "video_length_unknown",
        formatDuration(r.maxSeconds),
        `${name} allows videos up to ${formatDuration(r.maxSeconds)}, and the length of ${f.name} could not be read.`,
        f.name,
      );
    } else if (f.durationSeconds > r.maxSeconds) {
      add(
        "video_too_long",
        formatDuration(r.maxSeconds),
        `${name} allows videos up to ${formatDuration(r.maxSeconds)}. ${f.name} is ${formatDuration(f.durationSeconds)}.`,
        f.name,
      );
    } else if (r.minSeconds && f.durationSeconds < r.minSeconds) {
      add(
        "video_too_short",
        formatDuration(r.minSeconds),
        `${name} needs videos of at least ${formatDuration(r.minSeconds)}. ${f.name} is ${formatDuration(f.durationSeconds)}.`,
        f.name,
      );
    }
    if (f.width && f.height && r.aspectRatio) {
      const ratio = f.width / f.height;
      if (
        (r.aspectRatio.min && ratio < r.aspectRatio.min) ||
        (r.aspectRatio.max && ratio > r.aspectRatio.max)
      ) {
        add(
          "aspect_ratio",
          r.aspectRatioLabel ?? "its allowed shape",
          `${name} allows videos with an aspect ratio of ${r.aspectRatioLabel}. ${f.name} is ${f.width} by ${f.height} pixels.`,
          f.name,
        );
      }
    }
  }
  return issues;
}

/** One answer per selected network, so an error on one network never hides or changes another. */
export function checkMediaForNetworks(
  networks: readonly NetworkId[],
  files: readonly MediaFacts[],
): Record<NetworkId, MediaIssue[]> {
  const out = {} as Record<NetworkId, MediaIssue[]>;
  for (const network of networks) out[network] = checkMediaForNetwork(network, files);
  return out;
}

/** A library row (or anything shaped like one) as the facts the checks read. */
export function factsFromMedia(row: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
}): MediaFacts {
  return {
    name: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    durationSeconds: row.durationSeconds,
  };
}
