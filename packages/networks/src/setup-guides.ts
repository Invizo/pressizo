import { redirectUri } from "./accounts/config";
import type { NetworkId } from "./media-limits";

import type { LinkedInApp, SetupGroup } from "./setup-shapes";
import {
  stepsFor,
  type SetupChoice,
  type SetupField,
  type SetupSetting,
  type SetupStep,
} from "./setup-steps";

export type { SetupGroup };
export * from "./setup-steps";

export type SetupGuide = {
  network: NetworkId;
  /** Null when the network needs no developer app (Bluesky). */
  group: SetupGroup | null;
  /** Networks that become connectable when these values are saved. */
  sharedWith: NetworkId[];
  /** Where the owner creates the developer app. Empty for Bluesky. */
  portalUrl: string;
  portalLabel: string;
  /** The network's own pages these steps were checked against. */
  docUrls: string[];
  intro: string;
  /** The one thing to know before starting: what it costs, who reviews it or what the account needs. */
  fact: string;
  steps: SetupStep[];
  /** What kind of app this is, where that changes the steps. */
  choice?: SetupChoice;
  fields: SetupField[];
  permissionsNote: string;
  /** Whether the network reviews apps, in plain words. No processing times: none of the pages give one. */
  reviewNote: string;
  review: "none" | "self_service" | "required_for_others";
};

const idField = (label: string, help: string): SetupField => ({
  key: "clientId",
  label,
  secret: false,
  help,
});
const secretField = (label: string, help: string): SetupField => ({
  key: "clientSecret",
  label,
  secret: true,
  help,
});
const permission = (value: string): SetupSetting => ({ label: "Permission", value, copy: true });

const facebook: SetupGuide = {
  network: "facebook",
  group: "meta",
  sharedWith: ["facebook", "instagram"],
  portalUrl: "https://developers.facebook.com",
  portalLabel: "Meta for Developers",
  docUrls: [
    "https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow",
    "https://developers.facebook.com/docs/development/create-an-app/",
    "https://developers.facebook.com/docs/development/create-an-app/pages-use-case/",
  ],
  intro: "Facebook and Instagram use one Meta app. Make it once here and both networks become connectable.",
  fact: "One Meta app covers Facebook and Instagram. An Instagram account has to be a Business or Creator account that is linked to a Facebook Page.",
  choice: {
    label: "What will this app post to?",
    saved: false,
    options: [
      { value: "facebook", label: "Facebook Pages", help: "Instagram can be added later." },
      { value: "instagram", label: "Facebook and Instagram", help: "One more use case in the same app." },
    ],
  },
  steps: [
    {
      id: "app",
      title: "Create an app",
      body: "Sign in with the personal Facebook account that manages your Page, and register as a developer if Meta asks. Create an app. When Meta asks for use cases, choose:",
      settings: [
        { label: "Use case", value: "Manage everything on your Page" },
        { label: "Use case", value: "Manage messaging and content on Instagram", only: "instagram" },
      ],
    },
    {
      id: "page",
      title: "Add the Page permissions",
      body: "Open the Page use case, choose Customize, and add these three.",
      settings: ["pages_manage_posts", "pages_read_engagement", "read_insights"].map(permission),
    },
    {
      id: "instagram",
      only: "instagram",
      title: "Set up the Instagram use case",
      body: "Open it, choose Customize, then API setup with Facebook Login. Choose Add all required permissions, and check that these two are in the list.",
      settings: ["instagram_content_publish", "instagram_manage_insights"].map(permission),
      warning:
        "The Instagram account must be a Business or Creator account that is linked to a Facebook Page. A personal account cannot post through the API.",
    },
    {
      id: "callback",
      title: "Register the callback addresses",
      body: "Under Facebook Login for Business, Settings, add both as redirect URIs, exactly as shown.",
      shows: "callbacks",
    },
    {
      id: "values",
      title: "Paste the two values",
      body: "Both are in the app's settings, under Basic. You do not have to publish the app while you test: people with a role on the app can connect the Pages they manage.",
      shows: "values",
    },
  ],
  fields: [
    idField("App ID", "Shown in the app's settings, Basic."),
    secretField(
      "App secret",
      "Shown next to the App ID. Meta asks you to confirm your password to reveal it.",
    ),
  ],
  permissionsNote:
    "The Studio asks for permission to list your Pages, publish to them, and read their post numbers and followers.",
  reviewNote:
    "Meta reviews apps before people without a role on the app can use the publishing permissions, and may ask for business verification. Meta's pages give no review time. Until it passes, only people with a role on the app can connect, which is enough for your own company's Pages.",
  review: "required_for_others",
};

const { choice: _facebookOnly, ...meta } = facebook;
const instagram: SetupGuide = {
  ...meta,
  network: "instagram",
  intro:
    "Instagram uses the same Meta app as Facebook. If you already saved it for Facebook, there is nothing more to do here.",
  steps: stepsFor(facebook, "instagram"),
  docUrls: [
    "https://developers.facebook.com/docs/instagram-platform/content-publishing",
    "https://developers.facebook.com/docs/development/create-an-app/instagram-use-case/",
  ],
  permissionsNote:
    "The Studio asks for permission to see your linked Page, read the Instagram account, publish to it and read its numbers.",
};

const linkedInKinds: { value: LinkedInApp; label: string; help: string }[] = [
  { value: "profile", label: "Personal profiles", help: "LinkedIn does not review this." },
  { value: "pages", label: "Company pages", help: "Profiles too. LinkedIn reviews the request." },
];

export const SETUP_GUIDES: Record<NetworkId, SetupGuide> = {
  x: {
    network: "x",
    group: "x",
    sharedWith: ["x"],
    portalUrl: "https://console.x.com",
    portalLabel: "X developer console",
    docUrls: [
      "https://docs.x.com/fundamentals/developer-apps",
      "https://docs.x.com/x-api/getting-started/pricing",
      "https://docs.x.com/x-api/posts/creation-of-a-post",
      "https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code",
    ],
    intro: "X needs a developer app that belongs to the X account you want the Studio to post as.",
    fact: "X charges for each use of its API. Buy credits in its console before the first post.",
    steps: [
      {
        id: "app",
        title: "Create an app",
        body: "Sign in to the X developer console with that X account, accept the developer agreement and create an app.",
        warning:
          "X charges for each use of its API and has no subscription. Buy credits in the console before the first post. The console shows the current prices.",
      },
      {
        id: "auth",
        title: "Set up user authentication",
        body: "In the app's keys and tokens, choose Set up next to User authentication settings. Then set:",
        settings: [
          { label: "App permissions", value: "Read and write" },
          { label: "Type of app", value: "Web App, Automated App or Bot" },
          { label: "Website URL", value: "The address of your own website" },
        ],
        shows: "callbacks",
        addressField: "Callback URI / Redirect URL",
      },
      {
        id: "values",
        title: "Paste the two values",
        body: "X shows the OAuth 2.0 Client ID and Client Secret when you save the settings.",
        warning: "X shows the secret only once. Copy it before you close that page.",
        shows: "values",
      },
    ],
    fields: [
      idField("Client ID", "The OAuth 2.0 Client ID, not the API key."),
      secretField("Client secret", "The OAuth 2.0 Client Secret, not the API key secret."),
    ],
    permissionsNote:
      "The Studio asks X for permission to read your profile, write posts and upload pictures. It never asks for direct messages.",
    reviewNote:
      "X has no app review step. Posting stops when the credits you bought in the developer console run out.",
    review: "none",
  },
  linkedin: {
    network: "linkedin",
    group: "linkedin",
    sharedWith: ["linkedin"],
    portalUrl: "https://www.linkedin.com/developers/apps",
    portalLabel: "LinkedIn developer portal",
    docUrls: [
      "https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow",
      "https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api",
      "https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access",
      "https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview",
      "https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review",
    ],
    intro: "LinkedIn needs a developer app that is tied to your company's LinkedIn Page.",
    fact: "Personal profiles need no review. LinkedIn reviews every request to post to company pages.",
    choice: { label: "What will this app post to?", saved: true, options: linkedInKinds },
    steps: [
      {
        id: "app",
        only: "profile",
        title: "Create an app",
        body: "In the LinkedIn developer portal choose Create app. Pick your company's LinkedIn Page when it asks. An admin of that Page has to confirm the link.",
      },
      {
        id: "products",
        only: "profile",
        title: "Add two products",
        body: "On the app's Products tab, add both. You get them straight away.",
        settings: [
          { label: "Product", value: "Sign In with LinkedIn using OpenID Connect" },
          { label: "Product", value: "Share on LinkedIn" },
        ],
      },
      {
        id: "pages-app",
        only: "pages",
        title: "Create a separate app",
        body: "In the LinkedIn developer portal choose Create app, even if you already have one for profiles. Pick your company's LinkedIn Page when it asks. An admin of that Page has to confirm the link.",
        warning: "LinkedIn takes the request in the next step only from an app that has no other product.",
      },
      {
        id: "pages-product",
        only: "pages",
        title: "Request the company page product",
        body: "On the app's Products tab, request this one and fill in LinkedIn's form.",
        settings: [{ label: "Product", value: "Community Management API" }],
        note: "An app that already has the Advertising API works too. It has the same page permissions.",
      },
      {
        id: "callback",
        title: "Register the callback address",
        body: "On the Auth tab, under OAuth 2.0 settings, add this to Authorized redirect URLs, exactly as shown.",
        shows: "callbacks",
      },
      {
        id: "values",
        title: "Paste the two values",
        body: "Both are on the app's Auth tab.",
        shows: "values",
      },
    ],
    fields: [
      idField("Client ID", "Shown on the app's Auth tab."),
      secretField("Client secret", "Shown on the Auth tab under the Client ID."),
    ],
    permissionsNote:
      "For personal profiles the Studio asks for permission to know who you are and to post as you. For company pages it also asks to list the pages you administer, post to them, and read their posts and numbers.",
    reviewNote:
      "Sign In with LinkedIn and Share on LinkedIn need no review. LinkedIn reviews every request for the Community Management API. It is open to registered organizations only and asks for the legal name, address, website, privacy policy and a business email address. After a refusal you have to ask again with a new app. The first approval is for testing, with a limited number of calls, and you have to finish testing within twelve months. LinkedIn's pages give no processing time.",
    review: "required_for_others",
  },
  bluesky: {
    network: "bluesky",
    group: null,
    sharedWith: ["bluesky"],
    portalUrl: "",
    portalLabel: "",
    docUrls: ["https://github.com/bluesky-social/atproto/tree/main/lexicons/com/atproto"],
    intro:
      "Bluesky needs no developer app. Anyone who may connect accounts can do it with a handle and an app password.",
    fact: "Bluesky needs no developer app.",
    steps: [
      {
        id: "password",
        title: "Make an app password",
        body: "In Bluesky open Settings, then Privacy and security, then App passwords. Add one and name it after the Studio.",
        warning:
          "Bluesky shows it once, so copy it then. Do not tick the option that allows access to direct messages.",
      },
      {
        id: "connect",
        title: "Connect the account",
        body: "Here, choose Connect Bluesky and enter the handle and the app password. To end the Studio's access later, delete the app password on the same Bluesky page.",
      },
    ],
    fields: [],
    permissionsNote:
      "An app password can post, read and delete the account's own posts. Bluesky has no smaller permissions for it. Your main password is never asked for.",
    reviewNote: "Bluesky has no review. There is nothing to apply for.",
    review: "none",
  },
  facebook,
  instagram,
  threads: {
    network: "threads",
    group: "threads",
    sharedWith: ["threads"],
    portalUrl: "https://developers.facebook.com",
    portalLabel: "Meta for Developers",
    docUrls: [
      "https://developers.facebook.com/docs/threads",
      "https://developers.facebook.com/docs/threads/get-started/get-access-tokens-and-permissions",
      "https://developers.facebook.com/docs/development/create-an-app/threads-use-case/",
      "https://github.com/fbsamples/threads_api",
    ],
    intro:
      "Threads has its own app ID and secret. They are not the same as the Facebook and Instagram ones, even if they live in the same Meta app.",
    fact: "Until Meta approves the app, only accounts you invite as testers can connect.",
    steps: [
      {
        id: "app",
        title: "Create an app",
        body: "Create an app with this use case, or add the use case to the Meta app you already have.",
        settings: [{ label: "Use case", value: "Access the Threads API" }],
      },
      {
        id: "permissions",
        title: "Add the permissions",
        body: "Open the use case, choose Customize, and add these two.",
        settings: ["threads_content_publish", "threads_manage_insights"].map(permission),
      },
      {
        id: "callback",
        title: "Register the callback address",
        body: "In the use case's Settings, add this as a redirect URI, exactly as shown. Threads only accepts https addresses.",
        warning:
          "Click the address after you paste it, or the form does not keep it. If the form also wants an uninstall and a delete address, enter the same one. The Studio does not use those two.",
        shows: "callbacks",
      },
      {
        id: "testers",
        title: "Invite the Threads accounts",
        body: "Until Meta has approved the app, only testers can connect. Under App roles, Roles, add each account as a Threads Tester. Then accept the invite in Threads, under Account settings, Website permissions.",
      },
      {
        id: "values",
        title: "Paste the two values",
        body: "Both are in the use case's Settings, not in the app's Basic settings.",
        shows: "values",
      },
    ],
    fields: [
      idField("Threads app ID", "Shown in the Threads settings of the app, not the Facebook app ID."),
      secretField("Threads app secret", "Shown next to the Threads app ID."),
    ],
    permissionsNote:
      "The Studio asks for permission to read the basic profile, publish posts and read their numbers.",
    reviewNote:
      "Meta's app review also covers Threads. Accounts that are not testers on the app need the permissions approved first. The pages give no review time.",
    review: "required_for_others",
  },
  youtube: {
    network: "youtube",
    group: "google",
    sharedWith: ["youtube"],
    portalUrl: "https://console.cloud.google.com",
    portalLabel: "Google Cloud console",
    docUrls: [
      "https://developers.google.com/youtube/v3/guides/uploading_a_video",
      "https://developers.google.com/identity/protocols/oauth2/web-server",
    ],
    intro: "YouTube uploads go through a Google sign-in client that you create in a Google Cloud project.",
    fact: "Uploads stay private until your Google project passes YouTube's audit.",
    steps: [
      {
        id: "project",
        title: "Create a project",
        body: "In the Google Cloud console create a project. Then turn this on, under APIs and services.",
        settings: [{ label: "API", value: "YouTube Data API v3", copy: true }],
      },
      {
        id: "consent",
        title: "Set up the consent screen",
        body: "Enter an app name and a support address. While the app is in Testing mode, add each person who will connect as a test user.",
        note: "In Testing mode a connection ends after seven days and has to be renewed.",
      },
      {
        id: "client",
        title: "Create a client",
        body: "On the Clients page create a client and add the address to Authorized redirect URIs, exactly as shown.",
        settings: [{ label: "Application type", value: "Web application" }],
        shows: "callbacks",
      },
      {
        id: "values",
        title: "Paste the two values",
        body: "Google shows both when you create the client.",
        warning: "Google shows the secret only then. Copy it before you close that window.",
        shows: "values",
      },
    ],
    fields: [
      idField("Client ID", "Shown when you create the OAuth client."),
      secretField("Client secret", "Shown when you create the OAuth client."),
    ],
    permissionsNote:
      "The Studio asks Google for permission to upload videos to your channel and to read the channel's details and numbers.",
    reviewNote:
      "Google may verify the app before anyone outside your test users can sign in. While the app is in Testing mode, sign-ins stop working after seven days. Videos uploaded by a project that has not passed YouTube's API compliance audit are locked to private, and the API does not say so. Neither page gives a processing time.",
    review: "required_for_others",
  },
};

export const guideFor = (network: NetworkId): SetupGuide => SETUP_GUIDES[network];

export const setupGroupOf = (network: NetworkId): SetupGroup | null => SETUP_GUIDES[network].group;

/** Every address the owner must register for this network's developer app, in order. Meta needs both. */
export function callbackAddresses(appUrl: string, network: NetworkId): string[] {
  const guide = guideFor(network);
  if (!guide.group) return [];
  return guide.sharedWith.map((id) => redirectUri(appUrl, id));
}
