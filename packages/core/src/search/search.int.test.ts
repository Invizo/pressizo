import { afterAll, beforeAll, expect, it } from "vitest";
import { apps, posts, socialPosts } from "../db/schema";
import { createDoc } from "../docs/docs";
import type { GuardSession } from "../rbac/authorize";
import { createProject } from "../work/projects";
import { createTask } from "../work/tasks";
import type { Permission } from "../rbac/permissions";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { searchStudio } from "./search";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
const ALL: Permission[] = ["marketing.docs", "blog.view", "social.draft"];
const member = (id: string, appScope: string[] | null, permissions = ALL): GuardSession => ({
  member: { id, email: "a@example.com", name: "A", appScope },
  role: { id: "r", key: null, name: "Role", permissions },
});
const titles = async (who: GuardSession, words: string) =>
  (await searchStudio(fx.db, who, words)).map((f) => `${f.kind}: ${f.title}`);

beforeAll(async () => {
  fx = await createAuthFixture();
  ada = member(fx.ownerId, null);
  ben = member(await fx.addMember("ben@example.com"), ["gridora"]);
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true, inSite: true },
    { slug: "stackly", name: "Stackly", blogEnabled: true, inSite: true },
  ]);
  const post = { date: "2027-01-01", body: "" };
  await fx.db.insert(posts).values([
    { ...post, appSlug: "gridora", slug: "a", title: "Shelf news" },
    { ...post, appSlug: "stackly", slug: "b", title: "Shelf for others" },
  ]);
  const long = `${"word ".repeat(30)}shelf again`;
  await fx.db.insert(socialPosts).values([{ mainText: long, authorId: fx.ownerId }]);
  await createDoc(fx.db, ada, { title: "Shelf plan" });
  await createDoc(fx.db, ada, { title: "My shelf", privateToMe: true });
});
afterAll(() => fx.close());

it("finds docs and posts, each with the rights of the member", async () => {
  const all = await searchStudio(fx.db, ada, " shelf ");
  expect(all.map((f) => f.title)).toEqual(
    expect.arrayContaining(["Shelf plan", "My shelf", "Shelf news", "Shelf for others"]),
  );
  expect(all.find((f) => f.kind === "social")!.excerpt).toContain("shelf again");
  expect(await titles(ben, "shelf")).toEqual(["doc: Shelf plan", "blog: Shelf news"]);
  expect(await titles(member(ben.member.id, null, ["marketing.docs"]), "shelf")).toEqual(["doc: Shelf plan"]);
  expect(await titles(member(ben.member.id, null, ["ai.use"]), "shelf")).toEqual([]);
});

it("finds projects and tasks of their apps", async () => {
  const lead = member(fx.ownerId, null, ["marketing.tasks", "marketing.manage"]);
  const near = member(ben.member.id, ["gridora"], ["marketing.tasks"]);
  for (const appSlug of ["gridora", "stackly"]) {
    const made = await createProject(fx.db, lead, { name: `Garage ${appSlug}`, appSlug });
    if (!made.ok) throw new Error(made.message);
    const input = { projectId: made.id, name: `Paint it for ${appSlug}`, note: "The garage door" };
    await createTask(fx.db, lead, input, { today: "2027-01-01" });
  }
  expect(await titles(near, "garage")).toEqual(["project: Garage gridora", "task: Paint it for gridora"]);
  expect(await titles(member(ben.member.id, null, ["marketing.docs"]), "garage")).toEqual([]);
});

it("treats signs as text, and offers what changed last without words", async () => {
  expect(await titles(ada, "%")).toEqual([]);
  expect(await titles(ben, "")).toEqual(["doc: Shelf plan", "blog: Shelf news"]);
});
