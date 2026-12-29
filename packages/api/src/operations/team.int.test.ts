import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { confirmRegistration, register } from "@studio/core/auth/register";
import { createSession, lookupSession } from "@studio/core/auth/sessions";
import { activityLog, apps, members, rateLimitCounters } from "@studio/core/db/schema";
import { CATALOGUE } from "../catalogue";
import { createStudioFixture, type AssistantOf, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner: AssistantOf;
let admin: AssistantOf;
let writer: AssistantOf;
let count = 0;
const NOBODY = "00000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  fx = await createStudioFixture();
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
  owner = await fx.assistant("owner");
  admin = await fx.assistant("admin");
  writer = await fx.assistant("writer");
});
afterAll(() => fx.close());
beforeEach(() => fx.auth.db.delete(rateLimitCounters));

const roleId = async (name: string): Promise<string> =>
  (await owner.ok("list_team")).roles.find((r: { name: string }) => r.name === name).id;
const newMember = async (role: "writer" | "editor" | "owner" = "writer") =>
  fx.memberWithRole(`person-${++count}@example.com`, role);
const statusOf = async (id: string) =>
  (await fx.auth.db.select().from(members).where(eq(members.id, id)))[0]!.status;
const refusal = async (who: AssistantOf, name: string, input: unknown) => {
  const result = await who.call(name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, message: result.error.message };
};

describe("the team, for the assistant", () => {
  it("is out of reach for connected tools and for members who do not manage it", async () => {
    expect(CATALOGUE.filter((o) => o.area === "team")).toEqual([]);
    for (const name of ["list_team", "list_roles"])
      expect((await refusal(writer, name, {})).status).toBe(403);
    const { memberId } = await newMember();
    expect((await refusal(writer, "remove_member", { id: memberId })).status).toBe(403);
    expect(await statusOf(memberId)).toBe("active");
  });

  it("invites somebody with a role and apps, once the person has seen both by name", async () => {
    const input = { email: "nia@example.com", roleId: await roleId("Writer"), apps: ["gridora"] };
    expect(await admin.card("invite_member", input)).toMatchObject({
      title: "Invite somebody to the Studio",
      access: true,
      destructive: false,
      fields: [
        { label: "Email", before: null, after: "nia@example.com" },
        { label: "Role", before: null, after: "Writer" },
        { label: "Apps", before: null, after: "Gridora" },
      ],
    });
    expect(fx.auth.mailer.to("nia@example.com")).toEqual([]);

    const invited = await admin.ok("invite_member", input);
    expect(invited.message).toBe("The invitation is on its way to nia@example.com.");
    expect(fx.auth.mailer.to("nia@example.com")).toHaveLength(1);
    const { invitations } = await admin.ok("list_team");
    expect(invitations).toMatchObject([
      { id: invited.id, email: "nia@example.com", role: "Writer", apps: ["gridora"], expired: false },
    ]);
    // The link in the mail is a secret of the invited person.
    expect(JSON.stringify(invitations)).not.toMatch(/token|http/i);

    await admin.ok("resend_invitation", { id: invited.id });
    expect(fx.auth.mailer.to("nia@example.com")).toHaveLength(2);
    expect((await admin.card("cancel_invitation", { id: invited.id })).item).toBe("nia@example.com");
    await admin.ok("cancel_invitation", { id: invited.id });
    expect((await admin.ok("list_team")).invitations).toEqual([]);
  });

  it("refuses an app that is not there and a role above one's own", async () => {
    const role = await roleId("Writer");
    expect(
      await refusal(admin, "invite_member", { email: "a@example.com", roleId: role, apps: ["nowhere"] }),
    ).toEqual({ status: 404, message: 'The app "nowhere" was not found.' });
    const above = await refusal(admin, "invite_member", {
      email: "a@example.com",
      roleId: await roleId("Owner"),
      apps: null,
    });
    expect(above.status).toBe(403);
    const { memberId } = await newMember("owner");
    expect((await refusal(admin, "suspend_member", { id: memberId })).status).toBe(403);
    expect(fx.auth.mailer.to("a@example.com")).toEqual([]);
  });

  it("changes a role and the apps, with the values from before on the card", async () => {
    const { memberId, member } = await newMember();
    const input = { id: memberId, roleId: await roleId("Editor"), apps: ["gridora", "stackly"] };
    expect(await owner.card("change_member_access", input)).toMatchObject({
      item: `${member.name} (${member.email})`,
      link: "/team",
      access: true,
      fields: [
        { label: "Role", before: "Writer", after: "Editor" },
        { label: "Apps", before: "Every app", after: "Gridora, Stackly" },
      ],
    });
    expect((await owner.ok("change_member_access", input)).message).toBe(`${member.name} is now Editor.`);
    const listed = (await owner.ok("list_team")).members.find((m: { id: string }) => m.id === memberId);
    expect(listed).toMatchObject({ role: "Editor", apps: ["gridora", "stackly"] });
  });

  it("suspends, lets in again and removes, and signs the person out", async () => {
    const { memberId } = await newMember();
    const { token } = await createSession(fx.auth.deps, { memberId });
    expect((await owner.ok("suspend_member", { id: memberId })).message).toContain("cannot sign in");
    expect(await statusOf(memberId)).toBe("suspended");
    expect(await lookupSession(fx.auth.deps, token)).toBeNull();
    await owner.ok("restore_member", { id: memberId });
    expect(await statusOf(memberId)).toBe("active");
    expect(await owner.card("remove_member", { id: memberId })).toMatchObject({
      destructive: true,
      access: true,
      fields: [],
    });
    await owner.ok("remove_member", { id: memberId });
    expect(await statusOf(memberId)).toBe("removed");
    const [entry] = await fx.auth.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.targetId, memberId))
      .orderBy(activityLog.at)
      .limit(1);
    expect(entry).toMatchObject({ actorEmail: "owner@example.com" });
  });

  it("makes no card for somebody who is not there", async () => {
    await expect(owner.card("suspend_member", { id: NOBODY })).rejects.toThrow("That member was not found.");
  });

  it("lets somebody in who registered, or declines them", async () => {
    const waiting = async (email: string) => {
      const input = { email, password: "seven quiet green boats" };
      await (
        await register(fx.auth.deps, { ...input, name: "Ravi" })
      ).settled;
      const code = fx.auth.mailer.lastCode(email);
      await (
        await confirmRegistration(fx.auth.deps, { ...input, code })
      ).settled;
      const list = (await owner.ok("list_team")).waiting as { id: string; email: string }[];
      return list.find((w) => w.email === email)!.id;
    };
    const id = await waiting("ravi@example.com");
    const input = { id, roleId: await roleId("Viewer"), apps: null };
    expect(await owner.card("let_in_registration", input)).toMatchObject({ item: "Ravi (ravi@example.com)" });
    await owner.ok("let_in_registration", input);
    const { members: people, waiting: left } = await owner.ok("list_team");
    expect(people.find((m: { email: string }) => m.email === "ravi@example.com")).toMatchObject({
      role: "Viewer",
      status: "active",
    });
    expect(left).toEqual([]);
    const other = await waiting("spam@example.com");
    await owner.ok("decline_registration", { id: other });
    expect((await owner.ok("list_team")).waiting).toEqual([]);
  });
});

describe("the roles, for the assistant", () => {
  it("are made, changed and deleted, and the card names what is new and what goes", async () => {
    const { id } = await owner.ok("create_role", {
      name: "Reporter",
      permissions: ["blog.view", "blog.write"],
      apps: ["gridora"],
    });
    const change = { id, permissions: ["blog.view", "marketing.docs"], apps: null };
    const { permissions } = await owner.ok("list_roles");
    const label = (key: string) => permissions.find((p: { key: string }) => p.key === key).label;
    expect(await owner.card("change_role", change)).toMatchObject({
      item: "Reporter",
      access: true,
      fields: [
        { label: "Apps", before: "Gridora", after: "Every app" },
        { label: "May also", before: null, after: label("marketing.docs") },
        { label: "May no longer", before: null, after: label("blog.write") },
      ],
    });
    await owner.ok("change_role", change);
    const reporter = (await owner.ok("list_roles")).roles.find((r: { id: string }) => r.id === id);
    expect(reporter).toMatchObject({
      name: "Reporter",
      permissions: expect.arrayContaining(["blog.view", "marketing.docs"]),
      apps: null,
      fixed: false,
    });
    await owner.ok("delete_role", { id });
    expect((await owner.ok("list_roles")).roles.map((r: { id: string }) => r.id)).not.toContain(id);
  });

  it("cannot give more than one's own role, and the Owner stays", async () => {
    const ownerRole = await roleId("Owner");
    expect((await refusal(owner, "change_role", { id: ownerRole, name: "Boss" })).status).toBeGreaterThan(
      400,
    );
    const many = { name: "Everything", permissions: ["workspace.setup"], apps: null };
    const result = await admin.call("create_role", many);
    expect(result.ok).toBe(false);
  });
});
