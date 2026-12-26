import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createSession, lookupSession } from "../auth/sessions";
import { members, roles, sessions } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { authorize, inAppScope } from "./authorize";

describe("session lookup feeds the guard", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  it("returns the member's app scope and a role change shows on the very next lookup", async () => {
    const id = await fx.addMember("scoped@example.com");
    await fx.db
      .update(members)
      .set({ appScope: ["gridora"] })
      .where(eq(members.id, id));
    const { token } = await createSession(fx.deps, { memberId: id });
    const first = await lookupSession(fx.deps, token);
    expect(first?.member.appScope).toEqual(["gridora"]);
    expect(authorize(first, "blog.publish").ok).toBe(false);

    const [editor] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "editor"));
    await fx.db.update(members).set({ roleId: editor!.id }).where(eq(members.id, id));
    expect(authorize(await lookupSession(fx.deps, token), "blog.publish").ok).toBe(true);
  });

  it("a role limited to Gridora narrows a member who has all apps, and the member's own list narrows the role", async () => {
    const [role] = await fx.db
      .insert(roles)
      .values({ name: "Gridora crew", permissions: ["blog.view"], appScope: ["gridora"] })
      .returning();
    const all = await fx.addMember("all-apps@example.com");
    await fx.db.update(members).set({ roleId: role!.id, appScope: null }).where(eq(members.id, all));
    const one = await createSession(fx.deps, { memberId: all });
    expect((await lookupSession(fx.deps, one.token))?.member.appScope).toEqual(["gridora"]);

    const both = await fx.addMember("two-apps@example.com");
    await fx.db
      .update(members)
      .set({ roleId: role!.id, appScope: ["gridora", "fraudguard"] })
      .where(eq(members.id, both));
    const two = await createSession(fx.deps, { memberId: both });
    expect((await lookupSession(fx.deps, two.token))?.member.appScope).toEqual(["gridora"]);

    const other = await fx.addMember("other-app@example.com");
    await fx.db
      .update(members)
      .set({ roleId: role!.id, appScope: ["fraudguard"] })
      .where(eq(members.id, other));
    const three = await createSession(fx.deps, { memberId: other });
    const session = await lookupSession(fx.deps, three.token);
    expect(session?.member.appScope).toEqual([]);
    expect(inAppScope(session!, "fraudguard")).toBe(false);
  });

  it("a role change to its app list shows on the very next lookup", async () => {
    const id = await fx.addMember("narrowed@example.com");
    const [role] = await fx.db
      .insert(roles)
      .values({ name: "Two apps", permissions: ["blog.view"] })
      .returning();
    await fx.db.update(members).set({ roleId: role!.id }).where(eq(members.id, id));
    const { token } = await createSession(fx.deps, { memberId: id });
    expect((await lookupSession(fx.deps, token))?.member.appScope).toBeNull();
    await fx.db
      .update(roles)
      .set({ appScope: ["gridora"] })
      .where(eq(roles.id, role!.id));
    expect((await lookupSession(fx.deps, token))?.member.appScope).toEqual(["gridora"]);
  });

  it("a preview is honoured only while the member holds manage roles", async () => {
    const { token, session } = await createSession(fx.deps, { memberId: fx.ownerId });
    const [writer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
    await fx.db.update(sessions).set({ previewRoleId: writer!.id }).where(eq(sessions.id, session.id));
    expect((await lookupSession(fx.deps, token))?.preview?.name).toBe("Writer");

    const id = await fx.addMember("viewer@example.com");
    const other = await createSession(fx.deps, { memberId: id });
    await fx.db.update(sessions).set({ previewRoleId: writer!.id }).where(eq(sessions.id, other.session.id));
    expect((await lookupSession(fx.deps, other.token))?.preview).toBeNull();
  });
});
