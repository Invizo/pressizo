/** Just enough MP4 reading for the library: length, picture size and removing location atoms. */

type Box = { type: string; start: number; headerSize: number; end: number };

function readBox(buf: Buffer, offset: number, limit: number): Box | null {
  if (offset + 8 > limit) return null;
  let size = buf.readUInt32BE(offset);
  const type = buf.toString("latin1", offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > limit) return null;
    size = Number(buf.readBigUInt64BE(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  if (size < headerSize || offset + size > limit) return null;
  return { type, start: offset, headerSize, end: offset + size };
}

function* children(buf: Buffer, from: number, to: number): Generator<Box> {
  let at = from;
  while (at < to) {
    const box = readBox(buf, at, to);
    if (!box) return;
    yield box;
    at = box.end;
  }
}

const find = (buf: Buffer, parent: Box | null, type: string): Box | undefined => {
  const from = parent ? parent.start + parent.headerSize : 0;
  const to = parent ? parent.end : buf.length;
  for (const box of children(buf, from, to)) if (box.type === type) return box;
  return undefined;
};

export type Mp4Info = { durationSeconds: number | null; width: number | null; height: number | null };

export function readMp4(buf: Buffer): Mp4Info {
  const none: Mp4Info = { durationSeconds: null, width: null, height: null };
  try {
    const moov = find(buf, null, "moov");
    if (!moov) return none;
    let durationSeconds: number | null = null;
    const mvhd = find(buf, moov, "mvhd");
    if (mvhd) {
      const body = mvhd.start + mvhd.headerSize;
      const version = buf.readUInt8(body);
      const timescale = buf.readUInt32BE(body + (version === 1 ? 20 : 12));
      const duration = version === 1 ? Number(buf.readBigUInt64BE(body + 24)) : buf.readUInt32BE(body + 16);
      if (timescale > 0) durationSeconds = Math.round(duration / timescale);
    }
    let width: number | null = null;
    let height: number | null = null;
    for (const trak of children(buf, moov.start + moov.headerSize, moov.end)) {
      if (trak.type !== "trak") continue;
      const tkhd = find(buf, trak, "tkhd");
      if (!tkhd) continue;
      const body = tkhd.start + tkhd.headerSize;
      const version = buf.readUInt8(body);
      const sizeAt = body + (version === 1 ? 88 : 76);
      if (sizeAt + 8 > tkhd.end) continue;
      const w = Math.round(buf.readUInt32BE(sizeAt) / 65536);
      const h = Math.round(buf.readUInt32BE(sizeAt + 4) / 65536);
      if (w > 0 && h > 0) {
        width = w;
        height = h;
        break;
      }
    }
    return { durationSeconds, width, height };
  } catch {
    return none;
  }
}

/** Atoms that hold where a video was filmed: Apple and Android `©xyz`, 3GPP `loci`, and GPS data tracks. */
const LOCATION_TYPES = new Set(["\u00a9xyz", "loci", "gps ", "GPS ", "\u00a9loc"]);
const CONTAINERS = new Set(["moov", "udta", "trak", "mdia", "minf"]);

function scrub(buf: Buffer, from: number, to: number): void {
  for (const box of children(buf, from, to)) {
    if (LOCATION_TYPES.has(box.type)) {
      // Same size, so every offset in the file stays valid: turn the atom into free space.
      buf.fill(0, box.start + box.headerSize, box.end);
      buf.write("free", box.start + 4, "latin1");
    } else if (CONTAINERS.has(box.type)) {
      scrub(buf, box.start + box.headerSize, box.end);
    } else if (box.type === "meta") {
      scrub(buf, box.start + box.headerSize + 4, box.end); // meta is a full box: 4 bytes of version and flags
    } else if (box.type === "ilst") {
      scrub(buf, box.start + box.headerSize, box.end);
    }
  }
}

/** Blanks location atoms in place and returns the same buffer. */
export function stripMp4Location(buf: Buffer): Buffer {
  try {
    scrub(buf, 0, buf.length);
  } catch {
    // A file that cannot be walked is left as it is; the upload still passes the type check.
  }
  return buf;
}
