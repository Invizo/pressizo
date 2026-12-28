import { cookies } from "next/headers";
import { APP_COOKIE, appToShow } from "./app-choice";

/** `appToShow` for the page being rendered. It only narrows a list: what the member may see is checked by each query. */
export const chosenApp = async (inAddress: string | undefined, reachable: readonly { slug: string }[]) =>
  appToShow(inAddress, (await cookies()).get(APP_COOKIE)?.value, reachable);

/** The one app a page is about, or null for every app, also when the address names one the member cannot reach. */
export async function onlyApp<App extends { slug: string }>(
  inAddress: string | undefined,
  reachable: readonly App[],
): Promise<App | null> {
  const slug = await chosenApp(inAddress, reachable);
  return reachable.find((a) => a.slug === slug) ?? null;
}
