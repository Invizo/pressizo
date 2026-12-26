import pino, { type DestinationStream, type Logger } from "pino";
import { currentRequestId } from "./context";
import { scrub, scrubText } from "./redact";

export type LogOptions = {
  service: "web" | "worker" | "tools";
  level?: string;
  destination?: DestinationStream;
};

/**
 * One JSON line per event. Every argument passes through scrub() first, so a token, code, cookie or
 * address that ends up in an object or an error message is removed before it is written. The request ID
 * of the work in progress (see context.ts) is added to every line.
 */
export function createLogger(options: LogOptions): Logger {
  return pino(
    {
      // Quiet under vitest unless a test asks for a level, so test output stays readable.
      level: options.level ?? (process.env.VITEST ? "silent" : (process.env.LOG_LEVEL ?? "info")),
      base: { service: options.service },
      timestamp: pino.stdTimeFunctions.isoTime,
      mixin: () => {
        const requestId = currentRequestId();
        return requestId ? { requestId } : {};
      },
      hooks: {
        logMethod(args, method) {
          const clean = args.map((arg) => (typeof arg === "string" ? scrubText(arg) : scrub(arg)));
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return method.apply(this, clean as any);
        },
      },
    },
    options.destination,
  );
}

let shared: Logger | undefined;

/** The process-wide logger. Each process names its service once with `initLogger`. */
export function logger(): Logger {
  shared ??= createLogger({ service: "web" });
  return shared;
}

export function initLogger(options: LogOptions): Logger {
  shared = createLogger(options);
  return shared;
}
