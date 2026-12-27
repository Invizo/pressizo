import { cookies } from "next/headers";
import { APP_COOKIE, appToShow } from "./app-choice";

/** `appToShow` for the page being rendered. It only narrows a list: what the member may see is checked by each query. */
export const chosenApp = async (inAddress: string | undefined, reachable: readonly { slug: string }[]) =>
  appToShow(inAddress, (await cookies()).get(APP_COOKIE)?.value, reachable);
