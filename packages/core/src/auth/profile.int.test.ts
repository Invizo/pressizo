import { desc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { bootstrap } from "../bootstrap";
import { activityLog, invites, members, roles } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { MAIL_SUBJECT_EMAIL_CHANGED } from "./messages";
import {
  handleCancelEmail,
  handleConfirmEmail,
  handleRequestEmail,
  handleSetBio,
  handleSetName,
} from "./profile";
import { createSession, lookupSession } from "./sessions";
import { requestCode, verifyCode } from "./signin";

const NEW = "new@example.com";

describe("own profile", () => {
  let fx: AuthFixture;
  const fresh = async () => {
    await fx?.close();
    fx = await createAuthFixture();
  };
  beforeEach(fresh);
  afterAll(async () => fx.close());

  const signIn = async (memberId = fx.ownerId) => (await createSession(fx.deps, { memberId })).token;

  async function call(
    handler: typeof handleSetName,
    token: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) {
    const found = await lookupSession(fx.deps, token);
    const response = await handler(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/account/x`, {
        method: "POST",
        headers: {
          origin: fx.deps.appUrl,
          cookie: `${SESSION_COOKIE}=${token}`,
          "x-csrf-token": found ? csrfTokenFor(found.session.csrfSecret) : "",
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, data: (await response.json()) as { message?: string; error?: string } };
  }

  const owner = async () => (await fx.db.select().from(members).where(eq(members.id, fx.ownerId)))[0]!;
  const lastLog = async () =>
    (await fx.db.select().from(activityLog).orderBy(desc(activityLog.id)).limit(1))[0]!;
  /** The request's mail is sent after the answer. */
  const mailedCode = async (address = NEW) => {
    await new Promise((resolve) => setImmediate(resolve));
    return fx.mailer.lastCode(address);
  };
  const wrong = (code: string) => (code === "000000" ? "000001" : "000000");

  describe("name", () => {
    it("trims and saves the signed-in member's own name, and logs it", async () => {
      const other = await fx.addMember("writer@example.com");
      expect((await call(handleSetName, await signIn(), { name: "  Olive Owner  " })).status).toBe(200);
      expect((await owner()).name).toBe("Olive Owner");
      const [untouched] = await fx.db.select().from(members).where(eq(members.id, other));
      expect(untouched!.name).toBe("");
      expect(await lastLog()).toMatchObject({ action: "member.name_changed", memberId: fx.ownerId });
    });

    it("keeps Bangla and emoji names and lets an empty name clear it", async () => {
      const token = await signIn();
      for (const name of ["মেহেদী হাসান", "Ana 👩‍💻", ""]) {
        expect((await call(handleSetName, token, { name })).status).toBe(200);
        expect((await owner()).name).toBe(name);
      }
    });

    it("refuses control characters, line breaks, text direction overrides, long names and non-text", async () => {
      const token = await signIn();
      for (const name of ["a\nb", "a\tb", "a\u0000b", "a\u2028b", "a\u202eb", "x".repeat(81), 7, undefined]) {
        expect((await call(handleSetName, token, { name })).status).toBe(400);
      }
      expect((await owner()).name).toBe("");
    });

    it("refuses a forged or signed-out request", async () => {
      const token = await signIn();
      expect((await call(handleSetName, token, { name: "x" }, { "x-csrf-token": "no" })).status).toBe(403);
      expect((await call(handleSetName, "gone", { name: "x" })).status).toBe(401);
    });
  });

  describe("bio", () => {
    it("is saved for the signed-in member only, and logged without its text", async () => {
      const token = await signIn();
      const saved = await call(handleSetBio, token, { bio: " Runs the shop.\nWrites about stock. " });
      expect(saved).toEqual({ status: 200, data: { bio: "Runs the shop. Writes about stock." } });
      expect((await owner()).bio).toBe("Runs the shop. Writes about stock.");
      expect((await fx.db.select().from(members)).filter((m) => m.bio !== "")).toHaveLength(1);
      expect(await lastLog()).toMatchObject({ action: "member.bio_changed", details: {} });
      expect((await call(handleSetBio, token, { bio: "" })).status).toBe(200);
      expect((await owner()).bio).toBe("");
    });

    it("refuses an email address and says why, and a forged or signed-out request", async () => {
      const token = await signIn();
      const refusal = await call(handleSetBio, token, { bio: "Write to olive@example.com" });
      expect([refusal.status, refusal.data.message]).toEqual([
        400,
        "Leave the email address out. The bio is shown on public pages.",
      ]);
      expect((await call(handleSetBio, token, { bio: "x" }, { "x-csrf-token": "no" })).status).toBe(403);
      expect((await call(handleSetBio, "gone", { bio: "x" })).status).toBe(401);
      expect((await owner()).bio).toBe("");
    });
  });

  describe("bio", () => {
    it("is saved for the signed-in member only, and logged without its text", async () => {
      const token = await signIn();
      const saved = await call(handleSetBio, token, { bio: " Runs the shop.\nWrites about stock. " });
      expect(saved).toEqual({ status: 200, data: { bio: "Runs the shop. Writes about stock." } });
      expect((await owner()).bio).toBe("Runs the shop. Writes about stock.");
      expect((await fx.db.select().from(members)).filter((m) => m.bio !== "")).toHaveLength(1);
      expect(await lastLog()).toMatchObject({ action: "member.bio_changed", details: {} });
      expect((await call(handleSetBio, token, { bio: "" })).status).toBe(200);
      expect((await owner()).bio).toBe("");
    });

    it("refuses an email address and says why, and a forged or signed-out request", async () => {
      const token = await signIn();
      const refusal = await call(handleSetBio, token, { bio: "Write to olive@example.com" });
      expect([refusal.status, refusal.data.message]).toEqual([
        400,
        "Leave the email address out. The bio is shown on public pages.",
      ]);
      expect((await call(handleSetBio, token, { bio: "x" }, { "x-csrf-token": "no" })).status).toBe(403);
      expect((await call(handleSetBio, "gone", { bio: "x" })).status).toBe(401);
      expect((await owner()).bio).toBe("");
    });
  });

  describe("email address", () => {
    it("changes only after the code mailed to the new address, and tells the old one", async () => {
      const token = await signIn();
      const other = await signIn();
      expect((await call(handleRequestEmail, token, { email: " New@Example.com " })).status).toBe(200);
      expect((await owner()).email).toBe("owner@example.com");
      const code = await mailedCode();
      expect(fx.mailer.to("owner@example.com")).toHaveLength(0);

      expect((await call(handleConfirmEmail, token, { code })).status).toBe(200);
      expect((await owner()).email).toBe(NEW);
      await new Promise((resolve) => setImmediate(resolve));
      expect(fx.mailer.to("owner@example.com").map((m) => m.subject)).toEqual([MAIL_SUBJECT_EMAIL_CHANGED]);
      expect(await lookupSession(fx.deps, token)).not.toBeNull();
      expect(await lookupSession(fx.deps, other)).toBeNull();
      expect(await lastLog()).toMatchObject({
        action: "member.email_changed",
        details: { from: "owner@example.com", to: NEW },
      });
      // Used once.
      expect((await call(handleConfirmEmail, token, { code })).status).toBe(400);
    });

    it("changes nothing for a wrong or expired code, and cancels after five wrong ones", async () => {
      const token = await signIn();
      await call(handleRequestEmail, token, { email: NEW });
      let code = await mailedCode();
      fx.clock.advance(11 * 60_000);
      expect((await call(handleConfirmEmail, token, { code })).data.message).toContain("expired");

      await call(handleRequestEmail, token, { email: NEW });
      code = await mailedCode();
      for (let i = 0; i < 5; i++)
        expect((await call(handleConfirmEmail, token, { code: wrong(code) })).status).toBe(400);
      expect((await call(handleConfirmEmail, token, { code })).status).toBe(400);
      expect((await owner()).email).toBe("owner@example.com");
    });

    it("limits how many entries one member can try", async () => {
      const token = await signIn();
      let last = 0;
      for (let i = 0; i < 11; i++) last = (await call(handleConfirmEmail, token, { code: "000000" })).status;
      expect(last).toBe(429);
    });

    it("cancels the earlier code when asked again, and binds a code to the session that asked", async () => {
      const token = await signIn();
      await call(handleRequestEmail, token, { email: NEW });
      const first = await mailedCode();
      await call(handleRequestEmail, token, { email: "second@example.com" });
      const second = await mailedCode("second@example.com");
      if (first !== second) expect((await call(handleConfirmEmail, token, { code: first })).status).toBe(400);
      expect((await call(handleConfirmEmail, await signIn(), { code: second })).status).toBe(400);
      expect((await owner()).email).toBe("owner@example.com");
      expect((await call(handleCancelEmail, token, {})).status).toBe(200);
      expect((await call(handleConfirmEmail, token, { code: second })).status).toBe(400);
    });

    it("does not say that an address belongs to someone, and mails nothing there", async () => {
      await fx.addMember("taken@example.com");
      const token = await signIn();
      const taken = await call(handleRequestEmail, token, { email: "taken@example.com" });
      const free = await call(handleRequestEmail, token, { email: NEW });
      expect(taken).toEqual({ status: 200, data: { pending: "taken@example.com" } });
      expect(free).toEqual({ status: 200, data: { pending: NEW } });
      expect(fx.mailer.to("taken@example.com")).toHaveLength(0);
    });

    it("checks again that the address is free at the moment of the change", async () => {
      const token = await signIn();
      await call(handleRequestEmail, token, { email: NEW });
      const code = await mailedCode();
      await fx.addMember(NEW);
      expect((await call(handleConfirmEmail, token, { code })).status).toBe(400);
      expect((await owner()).email).toBe("owner@example.com");
    });

    it("refuses its own address and text that is no address", async () => {
      const token = await signIn();
      for (const email of ["owner@example.com", "nonsense", ""])
        expect((await call(handleRequestEmail, token, { email })).status).toBe(400);
    });

    it("limits how often codes can be asked for", async () => {
      const token = await signIn();
      let last = 0;
      for (let i = 0; i < 6; i++) last = (await call(handleRequestEmail, token, { email: NEW })).status;
      expect(last).toBe(429);
    });

    it("keeps sign-in codes and change codes apart", async () => {
      const token = await signIn();
      await call(handleRequestEmail, token, { email: NEW });
      const change = await mailedCode();
      expect((await verifyCode(fx.deps, { email: NEW, code: change })).result.ok).toBe(false);
      await (
        await requestCode(fx.deps, { email: "owner@example.com" })
      ).settled;
      const signInCode = fx.mailer.lastCode("owner@example.com");
      if (signInCode !== change)
        expect((await call(handleConfirmEmail, token, { code: signInCode })).status).toBe(400);
    });

    it("ends open sign-in codes for the old address and invites to the new one", async () => {
      const token = await signIn();
      await (
        await requestCode(fx.deps, { email: "owner@example.com" })
      ).settled;
      const oldCode = fx.mailer.lastCode("owner@example.com");
      const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "viewer"));
      await fx.db.insert(invites).values({
        email: NEW,
        roleId: role!.id,
        tokenHash: "hash",
        expiresAt: new Date(fx.clock.now.getTime() + 60_000),
      });
      await call(handleRequestEmail, token, { email: NEW });
      await call(handleConfirmEmail, token, { code: await mailedCode() });
      expect((await verifyCode(fx.deps, { email: "owner@example.com", code: oldCode })).result.ok).toBe(
        false,
      );
      const [invite] = await fx.db.select().from(invites).where(eq(invites.email, NEW));
      expect(invite!.status).toBe("revoked");
    });

    it("leaves one Owner with the new address after a restart", async () => {
      const token = await signIn();
      await call(handleRequestEmail, token, { email: NEW });
      await call(handleConfirmEmail, token, { code: await mailedCode() });
      expect(await bootstrap(fx.db, { ownerEmail: "owner@example.com" })).toEqual({ ownerCreated: false });
      const everyone = await fx.db.select({ email: members.email }).from(members);
      expect(everyone).toEqual([{ email: NEW }]);
    });
  });
});
