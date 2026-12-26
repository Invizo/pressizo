import { MAX_IMAGE_PIXELS } from "./limits";

const mb = (bytes: number): string => `${Math.round((bytes / 1048576) * 10) / 10} MB`;
export const formatBytes = (bytes: number): string =>
  bytes >= 1048576 ? mb(bytes) : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} bytes`;

export const MEDIA_MESSAGES = {
  unsupported: "This file is not a supported image or video",
  unsupportedHint: "Use a JPEG, PNG, WebP, GIF or SVG image, or an MP4 video.",
  tooLarge: (kind: "image" | "video", size: number, max: number) =>
    `This ${kind} is ${formatBytes(size)}. The largest ${kind} the library takes is ${formatBytes(max)}.`,
  over: (kind: "image" | "video", max: number) =>
    `This file is too large. The largest ${kind} the library takes is ${formatBytes(max)}.`,
  tooManyPixels: `This picture is too large to work with. Make it smaller than ${MAX_IMAGE_PIXELS / 1e6} megapixels.`,
  empty: "This file is empty.",
  appUnknown: "That app does not exist.",
  notFound: "File not found.",
  usedBy: (what: string) => `This file cannot be deleted: it is used by ${what}. Remove it there first.`,
  storageFailed: "The file could not be saved to storage. Nothing was added. Try again in a minute.",
  blogTooLarge: (size: number) => `This image is ${formatBytes(size)}. Blog images must be 1 MB or less.`,
  blogNeedsDescription: "This image has no description. Blog images need one for people who cannot see them.",
  blogNotImage: "Only JPEG, PNG, WebP and GIF images can be used in a blog post.",
  blogNoCopy: "This image is already under 1 MB, so no smaller copy is needed.",
  notYours:
    "Every app shares this file. Only the person who added it, or a member who works on every app, can change or delete it.",
} as const;
