import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  aiKeys,
  apps,
  autopilotRules,
  backupExecutions,
  backupStorages,
  githubInstallations,
  ideas,
  rateLimitCounters,
  repoConnection,
} from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import { chosenStorage } from "@studio/core/site/storage";
import { MOCK_REPO } from "@studio/github/testing";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { CATALOGUE } from "../catalogue";
import { createStudioFixture, type AssistantOf, type StudioFixture } from "../testing/fixture";

/** What an Owner sets up once: the repository, backups and Autopilot. */

let fx: StudioFixture;
let owner: AssistantOf;
let admin: AssistantOf;
let writer: AssistantOf;
const NOBODY = "00000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  resetAll();
  fx = await createStudioFixture();
  await fx.auth.db.update(apps).set({ blogEnabled: true, socialEnabled: true, inSite: true });
  owner = await fx.assistant("owner");
  admin = await fx.assistant("admin");
  writer = await fx.assistant("writer");
});
afterAll(() => fx.close());
beforeEach(() => fx.auth.db.delete(rateLimitCounters));

const refusal = async (who: AssistantOf, name: string, input: unknown = {}) => {
  const result = await who.call(name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, code: result.error.code, message: result.error.message };
};

it("connected tools have none of it", () => {
  const own = CATALOGUE.filter((o) => ["github", "backup"].includes(o.area) || /autopilot/.test(o.name));
  expect(own).toEqual([]);
});

describe("GitHub, for the assistant", () => {
  const repository = { account: "1001", repository: MOCK_REPO, branch: "main" };

  it("is connected from what the reads list, and disconnected", async () => {
    expect((await refusal(writer, "get_github")).status).toBe(403);
    const before = await owner.ok("get_github");
    expect(before).toMatchObject({ repository: null, accounts: [{ id: "1001", name: "example-org" }] });
    const { items } = await owner.ok("list_github_repositories", { account: "1001" });
    expect(items.map((r: { name: string }) => r.name)).toContain(MOCK_REPO);
    const branches = await owner.ok("list_github_branches", { account: "1001", repository: MOCK_REPO });
    expect(branches.items).toEqual(["main"]);

    expect((await owner.card("connect_repository", repository)).fields).toEqual([
      { label: "GitHub account", before: null, after: "example-org" },
      { label: "Repository", before: null, after: MOCK_REPO },
      { label: "Branch", before: null, after: "main" },
    ]);
    expect((await owner.ok("connect_repository", repository)).message).toMatch(/^Connected\. /);
    expect((await owner.ok("get_github")).repository).toMatchObject({ name: MOCK_REPO, status: "connected" });
    expect((await refusal(owner, "change_branch", { branch: "nope" })).code).toBe("branch_missing");
    await owner.ok("refresh_from_github");
    expect(await owner.card("disconnect_repository")).toMatchObject({ item: MOCK_REPO, destructive: true });
    await owner.ok("disconnect_repository");
    expect(await fx.auth.db.select().from(repoConnection)).toEqual([]);
  });

  it("asks an Owner about a waiting account", async () => {
    await fx.auth.db.insert(githubInstallations).values({
      installationId: "2002",
      accountLogin: "somebody-else",
      accountType: "User",
      status: "pending",
    });
    for (const name of ["allow_github_account", "remove_github_account"])
      expect((await refusal(admin, name, { account: "2002" })).status).toBe(403);
    expect(await owner.card("remove_github_account", { account: "2002" })).toMatchObject({
      item: "somebody-else",
      destructive: true,
      fields: [],
    });
    await owner.ok("remove_github_account", { account: "2002" });
    const { accounts } = await owner.ok("get_github");
    expect(accounts.map((a: { id: string }) => a.id)).toEqual(["1001"]);
  });

  it("keeps posts in the Studio when somebody chooses that", async () => {
    expect((await owner.card("choose_post_storage", { storage: "studio" })).fields).toEqual([
      { label: "Posts are kept", before: "On GitHub", after: "In the Studio" },
    ]);
    await owner.ok("choose_post_storage", { storage: "studio" });
    expect(await chosenStorage(fx.auth.db)).toBe("studio");
  });
});

describe("backups, for the assistant", () => {
  it("belong to Owners", async () => {
    expect((await refusal(admin, "get_backups")).status).toBe(403);
    expect((await refusal(admin, "start_backup")).status).toBe(403);
  });

  it("change only what is sent, and say what is wrong with it", async () => {
    const before = await owner.ok("get_backups");
    const change = { enabled: true, frequency: "0 3 * * *", local: { count: 5, days: 0, gigabytes: 0 } };
    const { fields } = await owner.card("change_backup_settings", change);
    expect(fields).toContainEqual(
      expect.objectContaining({ label: "Kept on this server", after: "5 backups" }),
    );
    expect(fields.find((f) => f.label === "When")?.after).toBe(
      "Monday 11 January, 03:00, then Tuesday 12 January, 03:00 (0 3 * * *)",
    );
    expect(fields.find((f) => f.label === "When")?.before).toContain("then");
    await owner.ok("change_backup_settings", change);
    const after = await owner.ok("get_backups");
    expect(after).toMatchObject({ ...change, timeoutSeconds: before.timeoutSeconds, s3: before.s3 });
    expect(after.next).toMatch(/T\d\d:00:00\.000Z$/);
    const wrong = await owner.call("change_backup_settings", { frequency: "sometimes" });
    expect(wrong).toMatchObject({ ok: false, status: 422, error: { problems: [{ field: "frequency" }] } });
  });

  it("start once at a time, and are deleted by name", async () => {
    const { id } = await owner.ok("start_backup");
    expect(await refusal(owner, "start_backup")).toMatchObject({ status: 409, code: "running" });
    expect((await owner.ok("get_backups")).backups).toMatchObject([{ id, copies: [] }]);
    expect((await owner.card("delete_backup", { id, alsoCopies: false })).item).toMatch(
      /^\w+ \d+ \w+ \d{4}, \d\d:\d\d$/,
    );
    expect((await refusal(owner, "delete_backup", { id: NOBODY })).status).toBe(404);
    // The worker makes it. Here nobody does, so it ends as one that was given up.
    await fx.auth.db.update(backupExecutions).set({ state: "failed", endedAt: new Date() });
    expect((await owner.ok("clean_backup_list", { what: "failed" })).message).toBe(
      "1 entry is off the list.",
    );
    expect((await owner.ok("get_backups")).backups).toEqual([]);
  });

  it("check and forget a storage, and never show its keys", async () => {
    const { box, media } = await fx.studio.backup();
    const keys = { accessKey: media.accessKeyId, secretKey: media.secretAccessKey };
    const [row] = await fx.auth.db
      .insert(backupStorages)
      .values({
        name: "Second place",
        protocol: "http",
        host: new URL(media.endpoint).hostname,
        port: Number(new URL(media.endpoint).port),
        bucket: "no-such-bucket",
        region: media.region,
        keysEnc: box.encryptJson(keys),
        usable: true,
        validatedAt: new Date(),
      })
      .returning();
    const shown = JSON.stringify(await owner.ok("get_backups"));
    expect(shown).toContain("Second place");
    for (const secret of [keys.secretKey, row!.keysEnc]) expect(shown).not.toContain(secret);
    const checked = await owner.ok("check_backup_storage", { id: row!.id });
    expect(checked).toMatchObject({ works: false, message: expect.stringContaining("bucket") });
    expect(await owner.card("remove_backup_storage", { id: row!.id })).toMatchObject({
      item: "Second place",
      destructive: true,
    });
    await owner.ok("remove_backup_storage", { id: row!.id });
    expect(await fx.auth.db.select().from(backupStorages)).toEqual([]);
  });
});

describe("Autopilot, for the assistant", () => {
  it("is switched on with the person's own key, shown in words, and switched off", async () => {
    const account = await fx.connect("x");
    const rule = {
      app: "gridora",
      allIdeas: true,
      accountIds: [account],
      writingSkillId: null,
      service: "openai",
      leadDays: 2,
      direct: false,
    };
    expect(await refusal(owner, "switch_autopilot_on", rule)).toMatchObject({ status: 409 });
    await fx.auth.db.insert(aiKeys).values({
      memberId: fx.auth.ownerId,
      provider: "openai",
      credentialEnc: fx.deps.box.encrypt("test-key"),
      model: "mock-model",
      checkedAt: new Date(),
      chosenAt: new Date(),
    });
    const { fields, item, public: seen } = await owner.card("switch_autopilot_on", rule);
    expect([item, seen]).toEqual(["Gridora", true]);
    expect(fields).toEqual(
      expect.arrayContaining([
        { label: "AI service", before: null, after: "ChatGPT (OpenAI)" },
        { label: "Written before the day", before: null, after: "2 days before" },
        { label: "Goes out without approval", before: null, after: "No" },
      ]),
    );
    await owner.ok("switch_autopilot_on", rule);
    expect((await owner.ok("get_autopilot")).items).toMatchObject([
      { app: "gridora", on: true, leadDays: 2 },
    ]);
    expect((await owner.card("switch_autopilot_on", { ...rule, leadDays: 4 })).fields).toEqual([
      { label: "Written before the day", before: "2 days before", after: "4 days before" },
    ]);
    // A Writer has no right to schedule, so nothing of theirs goes out by itself.
    expect((await refusal(writer, "switch_autopilot_on", { ...rule, direct: true })).status).toBe(403);
    expect((await owner.card("switch_autopilot_off", { app: null })).item).toBe("Ideas without an app");
    await owner.ok("switch_autopilot_off", { app: "gridora" });
    const [saved] = await fx.auth.db.select().from(autopilotRules);
    expect(saved).toMatchObject({ enabled: false, leadDays: 2 });
  });

  it("is decided for one idea", async () => {
    const made = await createIdea(fx.auth.db, fx.ownerGuard, { text: "Stock tips", appSlug: "gridora" });
    if (!made.ok) throw new Error(made.message);
    const { id } = made;
    expect(await owner.card("set_idea_autopilot", { id, autopilot: false })).toMatchObject({
      item: "Stock tips",
      fields: [{ label: "Autopilot", before: "As for its app", after: "Off" }],
    });
    await owner.ok("set_idea_autopilot", { id, autopilot: false });
    expect((await owner.ok("list_ideas")).items).toMatchObject([{ id, autopilot: false }]);
    await fx.auth.db.delete(ideas);
    expect((await refusal(owner, "set_idea_autopilot", { id, autopilot: true })).status).toBe(404);
  });
});
