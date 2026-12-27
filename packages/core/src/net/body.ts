/**
 * The only two ways the product reads a request's body. The announced length may be missing or wrong, so the bytes are
 * counted as they arrive: without that, anybody could fill the server's memory with one request that never ends.
 */

/** The bytes, or null when there are more than allowed. An answer from another server is read the same way. */
export async function readLimited(
  request: Pick<Request, "headers" | "body">,
  maxBytes: number,
): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length") ?? "0") > maxBytes) return null;
  if (!request.body) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
}

/** The text, or null when it is longer than allowed. A character takes three bytes at most. */
export async function readText(request: Request, maxCharacters: number): Promise<string | null> {
  const bytes = await readLimited(request, maxCharacters * 3);
  if (!bytes) return null;
  const text = new TextDecoder().decode(bytes);
  return text.length <= maxCharacters ? text : null;
}
