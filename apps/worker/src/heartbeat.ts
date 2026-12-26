import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const HEARTBEAT_FILE =
  process.env.WORKER_HEARTBEAT_FILE ?? path.join(tmpdir(), "studio-worker-heartbeat");
export const HEARTBEAT_MAX_AGE_MS = 60_000;

export function beat(file = HEARTBEAT_FILE, now = Date.now()): void {
  writeFileSync(file, String(now));
}

/** True when the worker wrote a heartbeat within the allowed age. */
export function isAlive(file = HEARTBEAT_FILE, now = Date.now(), maxAge = HEARTBEAT_MAX_AGE_MS): boolean {
  try {
    const last = Number(readFileSync(file, "utf8"));
    return Number.isFinite(last) && now - last <= maxAge;
  } catch {
    return false;
  }
}
