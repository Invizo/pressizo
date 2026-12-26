import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/** The Blog plan became the blog filter of the Content plan. Old links keep the month and the app they had. */
export default async function BlogPlanPage({ searchParams }: { searchParams: Search }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.set(key, value);
  }
  query.set("kind", "blog");
  redirect(`/plan?${query.toString()}`);
}
