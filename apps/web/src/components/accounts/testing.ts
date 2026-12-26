import { redirectUri } from "@studio/networks/accounts/config";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { SETUP_GUIDES } from "@studio/networks/setup-guides";
import type { GuideView, NetworkView, SetupView } from "./accounts-manager";

export const APP = "https://studio.example.com";

function guideView(id: NetworkId): GuideView {
  const g = SETUP_GUIDES[id];
  return {
    intro: g.intro,
    fact: g.fact,
    steps: g.steps,
    portalUrl: g.portalUrl,
    portalLabel: g.portalLabel,
    coverage: g.sharedWith.map((n) => NETWORK_NAMES[n]),
    callbacks: g.sharedWith.map((n) => ({
      network: n,
      name: NETWORK_NAMES[n],
      address: redirectUri(APP, n),
    })),
    fields: g.fields,
    permissionsNote: g.permissionsNote,
    reviewNote: g.reviewNote,
    choice: g.choice ?? null,
    addressNote: null,
  };
}

export const setupView = (over: Partial<SetupView> = {}): SetupView => ({
  source: "none",
  clientId: null,
  access: null,
  secretSaved: false,
  updatedAt: null,
  unreadable: false,
  lockedByServer: false,
  ...over,
});

/** A network as an Owner sees it on a Studio with nothing set up. */
export const networkView = (id: NetworkId, over: Partial<NetworkView> = {}): NetworkView => ({
  id,
  name: NETWORK_NAMES[id],
  permissions: ["Post on your behalf"],
  group: SETUP_GUIDES[id].group,
  offered: true,
  ready: false,
  needsApp: id !== "bluesky",
  canSetup: id !== "bluesky",
  setup: setupView(),
  guide: guideView(id),
  ...over,
});
