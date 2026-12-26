import type { MediaView } from "@studio/core/media/http";

/** Adds one picture to the file library, shared by every app. The server's own words come back when it refuses. */
export async function uploadImage(
  csrfToken: string,
  file: Blob,
  name: string,
  description = "",
): Promise<{ media: MediaView } | { message: string }> {
  try {
    const res = await fetch("/api/media", {
      method: "POST",
      headers: {
        "x-csrf-token": csrfToken,
        "x-file-name": encodeURIComponent(name),
        ...(description ? { "x-description": encodeURIComponent(description) } : {}),
      },
      body: file,
    });
    const data = (await res.json()) as { media?: MediaView; message?: string };
    if (res.status === 201 && data.media) return { media: data.media };
    return { message: data.message ?? "The image could not be uploaded." };
  } catch {
    return { message: "The Studio could not be reached. Check your connection and try again." };
  }
}
