import type { ShareSecret } from "@studio/networks/publishing/share";
import type { PublishDeps } from "@studio/networks/publishing/types";
import { accountDeps } from "./accounts";
import { authDeps } from "./auth";
import { mediaDeps } from "./media";
import { timeZone } from "./time-zone";

/** Social publishing as this process sees it: accounts (tokens, networks, mail) and the media library. */
export const publishDeps = async (): Promise<PublishDeps> => ({
  accounts: await accountDeps(),
  media: mediaDeps(),
  timeZone: await timeZone(),
});

/** The same with the secret that the address of a client's page is hashed with. */
export const shareDeps = async (): Promise<PublishDeps & ShareSecret> => ({
  ...(await publishDeps()),
  secret: authDeps().secret,
});
