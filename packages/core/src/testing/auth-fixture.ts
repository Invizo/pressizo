import { eq } from "drizzle-orm";
import { bootstrap } from "../bootstrap";
import { createDb, type Db } from "../db/client";
import { members, roles } from "../db/schema";
import type { AuthDeps } from "../auth/deps";
import type { Mail, Mailer } from "../mail/mailer";
import { createTempDatabase, type TempDatabase } from "./database";

export const TEST_SECRET = "test-only-auth-secret-not-for-real-use-000";
export const TEST_APP_URL = "https://studio.example.com";

/** A mailer that keeps messages in memory, so tests read codes without a mail server. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];
  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
  }
  to(address: string): Mail[] {
    return this.sent.filter((m) => m.to === address);
  }
  /** The 6-digit code in the newest message to an address. */
  lastCode(address: string): string {
    const mail = this.to(address)
      .filter((m) => /\b\d{6}\b/.test(m.text))
      .at(-1);
    const code = mail?.text.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`no code mailed to ${address}`);
    return code;
  }
}

export type AuthFixture = {
  deps: AuthDeps;
  db: Db;
  temp: TempDatabase;
  mailer: MemoryMailer;
  clock: { now: Date; advance: (ms: number) => void };
  ownerId: string;
  addMember: (email: string, status?: "active" | "suspended") => Promise<string>;
  close: () => Promise<void>;
};

/** A migrated throwaway database with the Owner owner@example.com and a controllable clock. */
export async function createAuthFixture(overrides: Partial<AuthDeps> = {}): Promise<AuthFixture> {
  const temp = await createTempDatabase({ migrated: true });
  const handle = createDb(temp.url, 4);
  const db = handle.db;
  await bootstrap(db, { ownerEmail: "owner@example.com" });
  const [owner] = await db.select().from(members).where(eq(members.email, "owner@example.com"));
  const mailer = new MemoryMailer();
  const clock = {
    now: new Date("2027-01-10T09:00:00.000Z"),
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
  const deps: AuthDeps = {
    db,
    secret: TEST_SECRET,
    appUrl: TEST_APP_URL,
    trustProxy: true,
    mailer,
    now: () => clock.now,
    ...overrides,
  };
  return {
    deps,
    db,
    temp,
    mailer,
    clock,
    ownerId: owner!.id,
    async addMember(email, status = "active") {
      const [role] = await db.select().from(roles).where(eq(roles.builtInKey, "viewer"));
      const [row] = await db
        .insert(members)
        .values({ email, roleId: role!.id, status })
        .returning({ id: members.id });
      return row!.id;
    },
    async close() {
      await handle.sql.end();
      await temp.drop();
    },
  };
}
