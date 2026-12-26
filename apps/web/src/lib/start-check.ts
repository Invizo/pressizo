import { config } from "@studio/core/config";
import { logger } from "@studio/core/logging/logger";

/**
 * Reads the settings when the server starts and ends the process when one is wrong. Throwing is not enough: Next.js
 * logs an error from its start hook and then keeps running, answering every request with a 500.
 */
export function checkSettings(exit: (code: number) => void = process.exit): void {
  try {
    config();
  } catch (error) {
    logger().fatal(
      { event: "web.refused_to_start", err: error },
      "the settings are not valid, the web server stops",
    );
    exit(1);
  }
}
