import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { isSafeKey } from "./plan";
import { readManifest } from "./run";

/** One backup as one file, `studio-<stamp>.tar.gz`: the dump, the manifest and its files, in the layout of the folder. */

/** COPYFILE_DISABLE: the tar of macOS would add its own notes about each file. */
const env = { ...process.env, COPYFILE_DISABLE: "1" };

/** Writes the archive as it is read, so that nothing is kept on the disk. An error ends the stream with that error. */
export async function packBackup(dir: string, name: string): Promise<Readable> {
  const files = await readManifest(dir, name);
  const list = [
    `postgres/${name}.dump`,
    ...(files ? [`media/manifests/${name}.manifest.json`] : []),
    ...(files ?? []).filter((f) => isSafeKey(f.key)).map((f) => `media/objects/${f.key}`),
  ];
  const child = spawn("tar", ["-czf", "-", "-C", dir, "--null", "-T", "-"], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let problem = "";
  child.stderr.on("data", (chunk: Buffer) => (problem = `${problem}${chunk}`.slice(0, 1000)));
  child.on("error", (error) => child.stdout.destroy(error));
  child.on("exit", (code) => {
    if (code) child.stdout.destroy(new Error(`tar failed with exit code ${code}: ${problem.trim()}`));
  });
  child.stdout.on("close", () => child.kill());
  child.stdin.on("error", () => {});
  child.stdin.end(list.map((file) => `${file}\0`).join(""));
  return child.stdout;
}

/** The dump and the manifest in an archive, without unpacking it. They come first, so little of it is read. */
export async function lookIntoArchive(
  file: string,
): Promise<{ dump: string; manifest: string | null } | null> {
  const child = spawn("tar", ["-tzf", file], { env, stdio: ["ignore", "pipe", "ignore"] });
  child.on("error", () => child.stdout.destroy());
  let dump: string | null = null;
  let manifest: string | null = null;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const name = line.replace(/^\.\//, "");
      if (/^postgres\/[\w.-]+\.dump$/.test(name)) dump ??= name;
      if (/^media\/manifests\/[\w.-]+\.manifest\.json$/.test(name)) manifest ??= name;
      if (dump && (manifest || name.startsWith("media/objects/"))) break;
    }
  } catch {
    return null;
  } finally {
    child.kill();
  }
  return dump ? { dump, manifest } : null;
}

/** Unpacks into a folder of its own. tar itself refuses names that climb out and links that lead out. */
export async function unpack(file: string, into: string): Promise<void> {
  await mkdir(into, { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const child = spawn("tar", ["-xzf", file, "-C", into], { env, stdio: ["ignore", "ignore", "pipe"] });
    let problem = "";
    child.stderr.on("data", (chunk: Buffer) => (problem = `${problem}${chunk}`.slice(0, 1000)));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`The archive could not be unpacked: ${problem.trim()}`)),
    );
  });
}
