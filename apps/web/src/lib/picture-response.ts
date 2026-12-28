import { jsonResponse } from "@studio/core/auth/http";

/** A picture the Studio fetched from a network, or 404 so the page shows the first letters. */
export function pictureResponse(bytes: Buffer | null): Response {
  if (!bytes) return jsonResponse(404, { error: "not_found", message: "There is no picture." });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/webp",
      "cache-control": "private, max-age=900",
      "x-content-type-options": "nosniff",
    },
  });
}
