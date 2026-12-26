/**
 * Live smoke tests against real networks (`pnpm test:live`). Each network runs only when all of its
 * LIVE_<NETWORK>_* variables are set, and posts, reads back and deletes a test post on that test account.
 * Without variables every network is reported as skipped with the names it needs, and the exit code is 0.
 * Logic lives in packages/networks/src/adapters/live.ts, where it is tested against the mock servers.
 */
import { formatLive, runLive } from "../packages/networks/src/adapters/live";

const outcomes = await runLive(process.env);
console.log(formatLive(outcomes));
process.exit(outcomes.some((o) => o.status === "failed") ? 1 : 0);
