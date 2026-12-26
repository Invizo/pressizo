import type { PublishDeps } from "@studio/networks/publishing/types";
import { accountDeps } from "./accounts";
import { mediaDeps } from "./media";
import { timeZone } from "./time-zone";

/** Social publishing as this process sees it: accounts (tokens, networks, mail) and the media library. */
export const publishDeps = async (): Promise<PublishDeps> => ({
  accounts: await accountDeps(),
  media: mediaDeps(),
  timeZone: await timeZone(),
});
