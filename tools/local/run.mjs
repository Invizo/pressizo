// Shared by `pnpm check` and `pnpm e2e:local`: child processes and throwaway containers that never outlive the command.
import { execFile, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";

export const root = path.join(import.meta.dirname, "../..");
const exec = promisify(execFile);
const children = new Set();
const containers = new Set();
let stopping = false;
/** True once the command is ending, when its programs stop because it stops them. */
export const isStopping = () => stopping;

/** Starts a program in its own process group, with its output in `log`. `done` resolves with the exit code. */
export function start(command, args, { cwd = root, env = {}, log }) {
  const out = openSync(log, "w");
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", out, out],
    detached: true,
  });
  closeSync(out);
  children.add(child);
  const done = new Promise((resolve) => {
    const end = (code) => {
      children.delete(child);
      resolve(code ?? 1);
    };
    child.on("exit", end);
    child.on("error", () => end(127));
  });
  return { child, done };
}

export async function sh(command, args, options = {}) {
  const { stdout } = await exec(command, args, { cwd: root, maxBuffer: 32 * 1024 * 1024, ...options });
  return stdout.trim();
}

/** Images and settings come from compose.test.yaml, so a local run uses the versions of the full gate. */
export async function composeConfig() {
  return JSON.parse(await sh("docker", ["compose", "-f", "compose.test.yaml", "config", "--format", "json"]));
}

const containerOf = (name) => `studio-run-${process.pid}-${name}`;

/** Makes pg_dump and pg_restore the ones of the Postgres container, which are as new as the server. */
export const pgTools = () => ({
  STUDIO_PG_CONTAINER: containerOf("postgres"),
  PATH: `${path.join(root, "tools/local/pg-bin")}:${process.env.PATH}`,
});

/** Starts one backing service with its data in memory. Returns the port on this computer for each container port. */
export async function service(config, name, ports) {
  const s = config.services[name];
  const id = containerOf(name);
  const args = ["run", "-d", "--rm", "--name", id, "--label", "studio-local-run", "--memory", "512m"];
  for (const [key, value] of Object.entries(s.environment ?? {})) args.push("-e", `${key}=${value}`);
  for (const dir of [s.tmpfs ?? []].flat()) args.push("--tmpfs", dir);
  for (const port of ports) args.push("-p", `127.0.0.1::${port}`);
  args.push(s.image);
  // The data is thrown away, so Postgres need not wait for a disk.
  if (name === "postgres")
    args.push("postgres", "-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off");
  if (name === "postgres") args.push("-c", "max_connections=300");
  containers.add(id);
  await sh("docker", args);
  const test = s.healthcheck.test;
  const probe = test[0] === "CMD-SHELL" ? ["sh", "-c", test[1]] : test.slice(1);
  await waitFor(name, () => sh("docker", ["exec", id, ...probe]));
  const mapped = {};
  for (const port of ports)
    mapped[port] = Number((await sh("docker", ["port", id, `${port}/tcp`])).split("\n")[0].split(":").at(-1));
  return mapped;
}

export async function waitFor(name, probe, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    try {
      await probe();
      return;
    } catch (error) {
      if (Date.now() > end) throw new Error(`${name} was not ready after ${seconds} s`, { cause: error });
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

export const answers = (url) => async () => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
};

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Stops only what this command started. */
export async function cleanUp() {
  stopping = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // It has ended already.
    }
  }
  const ids = [...containers];
  containers.clear();
  await Promise.all(ids.map((id) => sh("docker", ["rm", "-f", id]).catch(() => {})));
}

/** Runs `main`, cleans up on every way out, and stops everything at the time limit. */
export function runMain(main, limitSeconds) {
  let ending = false;
  const end = async (code, message) => {
    if (ending) return;
    ending = true;
    if (message) console.error(message);
    await cleanUp();
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => end(130, `stopped by ${signal}`));
  setTimeout(
    () => end(1, `STOPPED at the ${limitSeconds} s limit. The parts without a result did not finish.`),
    limitSeconds * 1000,
  ).unref();
  main().then(
    (code) => end(code),
    (error) =>
      end(
        1,
        error instanceof Error ? `${error.message}${error.stderr ? `\n${error.stderr}` : ""}` : String(error),
      ),
  );
}

export const tail = (file, lines) =>
  readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
