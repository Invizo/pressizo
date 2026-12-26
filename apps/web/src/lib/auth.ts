import { createSmtpMailer, type Mailer } from "@studio/core/mail/mailer";
import type { AuthDeps } from "@studio/core/auth/deps";
import { proxyTrust } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";

let mailer: Mailer | undefined;

/** The sign-in code's view of this process: database, secret, address, SMTP. */
export function authDeps(): AuthDeps {
  const cfg = config();
  mailer ??= createSmtpMailer(cfg);
  return {
    db: db(),
    secret: cfg.AUTH_SECRET,
    appUrl: cfg.APP_URL,
    trustProxy: proxyTrust(cfg),
    mailer,
  };
}
