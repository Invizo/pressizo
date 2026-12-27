import type { MediaDeps } from "@studio/core/media/service";
import type { AccountDeps } from "../accounts/types";

/**
 * What publishing needs from outside: the account side (database, encryption key, network settings, mail,
 * optional `fetch` and `now` for tests) and the media library (the bucket the files are read from).
 */
export type PublishDeps = {
  accounts: AccountDeps;
  media: MediaDeps;
  /** The workspace time zone, for times written in a mail. Without it they are written, and named, in UTC. */
  timeZone?: string;
  /** Waits between status polls inside adapters. Tests pass an instant one. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * How long a delivery may stay in `sending` before another worker treats it as left behind by a crash.
   * Must be longer than the longest upload; default 15 minutes.
   */
  staleSendingSeconds?: number;
};

/** A row that has been `sending` since before this moment was left behind by a worker that died. */
export const staleBefore = (deps: PublishDeps): Date =>
  new Date(nowOf(deps).getTime() - (deps.staleSendingSeconds ?? 15 * 60) * 1000);

export type Failure = {
  ok: false;
  status: number;
  code: string;
  message: string;
  /** Set when the composer checks refuse the post: what to fix, per network. */
  problems?: { network: string; message: string }[];
};
export const failure = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

export const nowOf = (deps: PublishDeps): Date => (deps.accounts.now ? deps.accounts.now() : new Date());
