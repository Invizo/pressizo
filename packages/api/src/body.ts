export { readLimited } from "@studio/core/net/body";

/** A 4 MB image as base64, with room for the rest of the call. */
export const MAX_JSON_BYTES = 6 * 1024 * 1024;
