import nodemailer from "nodemailer";
import type { Config } from "../config";

export type Mail = { to: string; subject: string; text: string };

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Sends through the SMTP server named in the configuration (Mailpit locally). */
export function createSmtpMailer(
  cfg: Pick<Config, "SMTP_HOST" | "SMTP_PORT" | "SMTP_SECURE" | "SMTP_USER" | "SMTP_PASSWORD" | "MAIL_FROM">,
): Mailer {
  const transport = nodemailer.createTransport({
    host: cfg.SMTP_HOST,
    port: cfg.SMTP_PORT,
    secure: cfg.SMTP_SECURE,
    auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASSWORD ?? "" } : undefined,
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    async send(mail) {
      await transport.sendMail({ from: cfg.MAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}
