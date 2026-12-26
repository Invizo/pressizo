import { readFileSync, statSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * "The Studio is being restored", as a file in the backup folder: the web app and the worker both have that folder, and
 * the database cannot hold the note because it is the thing being replaced. Whoever restores renews the file; one that
 * is a minute old belongs to a worker that stopped, and counts for nothing.
 */
export type Maintenance = { step: string };

const FRESH_MS = 60_000;
const RENEW_MS = 10_000;
const fileIn = (dir: string) => join(dir, "maintenance.json");

export function readMaintenance(dir: string, now = Date.now()): Maintenance | null {
  try {
    const file = fileIn(dir);
    if (now - statSync(file).mtimeMs > FRESH_MS) return null;
    return JSON.parse(readFileSync(file, "utf8")) as Maintenance;
  } catch {
    return null;
  }
}

export async function beginMaintenance(dir: string, step: string) {
  await mkdir(dir, { recursive: true });
  let present = step;
  const write = () => writeFile(fileIn(dir), JSON.stringify({ step: present } satisfies Maintenance));
  await write();
  const timer = setInterval(() => void write().catch(() => {}), RENEW_MS);
  return {
    async step(next: string) {
      present = next;
      await write();
    },
    async end() {
      clearInterval(timer);
      await rm(fileIn(dir), { force: true });
    },
  };
}
