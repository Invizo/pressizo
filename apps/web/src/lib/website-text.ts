const websites = (n: number) => (n === 1 ? "1 website has" : `${n} websites have`);
const number = (n: number) => n.toLocaleString("en-GB");

/** Words about websites that read posts: the page "Your website" and its row on an app's card on Integrations. */
export const websiteText = {
  heading: "Your website",

  // On Integrations
  row: "Website",
  nobodyReads: "Not connected yet. With a key, it shows the published posts.",
  blogFirst: "Turn Blog on, then you can connect it.",
  readers: (n: number) => `${websites(n)} a key for the published posts.`,
  readersPaused: "Website access is paused, so no website gets posts right now.",
  ownerConnects: "An Owner connects a website to these posts.",
  connect: "Connect",
  connectLabel: (name: string) => `Connect the website of ${name}`,
  manage: "Manage",
  manageLabel: (name: string) => `Manage the website access of ${name}`,

  // The page
  partsLabel: "Parts of API",
  scriptsPart: "Scripts",
  intro: "Let your website show the published posts of this Studio. It asks for them with a key of its own.",

  onlyApp: (name: string) => `Only ${name} is shown.`,
  hiddenKeys: (n: number) =>
    n === 1 ? "1 key of another app is not shown." : `${n} keys of other apps are not shown.`,
  showAllApps: "Show all apps",

  emptyTitle: "Give your website a key",
  emptyBody:
    "With it, your website reads the published posts of one app. It cannot see drafts or scheduled posts, and it cannot change anything.",
  siteFirstTitle: "Add your site first",
  siteFirstBody:
    "Every key belongs to one site or product. Add yours on Integrations, with its Blog on. Then you create the key here.",
  blogOffTitle: (name: string) => `The Blog of ${name} is off`,
  blogOffBody: "A key reads the Blog of an app. Switch it on on Integrations, then create the key here.",
  toIntegrations: "Open Integrations",
  memberTitle: (connected: boolean, name?: string) =>
    connected
      ? `Website access is set up${name ? ` for ${name}` : ""}`
      : `No website is connected${name ? ` to ${name}` : ""}`,
  memberBody:
    "Only an Owner makes and ends keys. The guide below is open to everyone, for whoever builds the website.",
  httpsTitle: "Set up https first",

  statusTitle: (n: number) => (n === 0 ? "No key works any more" : `${websites(n)} a key`),
  statusBody: "They can read published posts and nothing else.",
  statusEnded: "Every key is past its last day. Create a new one to connect the website again.",
  busyTitle: "More requests than allowed",
  busyKey: (name: string, refused: number) =>
    `The key of ${name} is over its limit. ${number(refused)} requests were refused in the last hour.`,
  busyBody:
    "The Studio itself works as usual. If these requests are not from your website, end the key and make a new one.",
  pausedTitle: "Website access is paused",
  pausedBody:
    "Every key gets the answer 503 and no post leaves the Studio. Websites that keep a copy go on showing it.",
  pause: "Pause website access",
  /** The same button while one website is chosen, because it stops the others too. */
  pauseAll: "Pause all websites",
  pauseTitle: "Pause website access?",
  pauseBody:
    "All websites get no more posts until you resume. Use it when requests come in that you do not know.",
  pausing: "Pausing",
  pausedToast: "Website access is paused.",
  resume: "Resume website access",
  resuming: "Resuming",
  resumedToast: "Website access works again.",

  keysLabel: "Keys of websites",
  keyOf: (app: string, lastFour: string) => `${app}, key ends in ${lastFour}`,
  lastUsed: "Last used",
  never: "Never",
  lastDay: "Last 24 hours",
  noRequests: "No requests",
  counted: (answered: number, refused: number) => `${number(answered)} answered, ${number(refused)} refused`,
  limit: "Limit",
  perMinute: (n: number) => `${n} a minute`,
  ends: "Works until",
  neverEnds: "Never ends",
  ended: "Past its last day",
  endKey: "End key",
  endLabel: (name: string) => `End key of ${name}`,
  endTitle: (name: string) => `End the key of ${name}?`,
  endBody:
    "The website gets no more posts from its next request on. It keeps showing the copy it has, if it keeps one. An ended key cannot be turned on again. To change a key without a gap, create the new one first, put it into the website, then end this one.",
  ending: "Ending",
  endedToast: (name: string) => `The key of ${name} was ended.`,

  // Creating
  create: "Create a key",
  createTitle: "Create a key for a website",
  createSubmit: "Create key",
  creating: "Creating",
  nameLabel: "Name",
  nameHelp: "So you know it later, for example the address of the website.",
  appLabel: "App",
  appHelp: "The key reads this app's published posts only.",
  limitLabel: "Requests a minute",
  limitHelp: "120 is enough for a website that keeps a copy.",
  daysLabel: "Works until",
  daysHelp: (remindDays: number) => `Home reminds you ${remindDays} days before.`,
  daysHelpNever: "It works until you end it here.",
  days: (days: number, date: string) => `${date} (${days} days)`,
  onceTitle: (name: string) => `The key of ${name}`,
  onceBody: "Copy it now. The Studio keeps only a fingerprint of it and cannot show it again.",
  onceLabel: "Key",
  onceWhere: "It belongs in your website's environment settings as PRESSIZO_CONTENT_KEY.",
  onceDone: "I have copied it",
  cancel: "Cancel",

  // The guide
  guideTitle: "Connect it",
  guideIntro: "For whoever builds the website. The examples use the app you choose here.",
  guideIntroFor: (name: string) => `For whoever builds the website. The examples are for ${name}.`,
  onThisPage: "On this page",
  description: "OpenAPI file",
  request: "Request",
  answer: "Answer",

  keyTitle: "The key",
  keyBody:
    'An Owner makes the key at the top of this page with "Create a key". It is shown once, so copy it then. Put both values into the environment settings of your website.',
  keyWarning:
    "Never write the key into a page, an app or a repository: everyone who opens the page could read it.",
  envLabel: "Environment settings",

  listTitle: "All posts",
  listBody: "The published posts of the app, newest first. No published post gives an empty list.",
  listAddress: "Address of all posts",
  query: "In the address",
  listFields: "Each post in posts",
  nextCursor:
    "nextCursor stands beside posts: send it back as cursor for the next page. It is null on the last one.",

  postTitle: "One post",
  postBody: "Ask with the slug of a listed post. Its text comes as Markdown and as safe HTML.",
  postAddress: "Address of one post",
  postFields: "In post, besides everything above",

  categoriesTitle: "Categories",
  categoriesBody:
    "The categories of your published posts, for a menu on your website. A category that so far has only drafts is not in the list. You set them up for each site on Categories.",
  categoriesFilter:
    "Add ?category= with a name to the address of all posts, and only its posts come. Check the name your visitor asks for against this list first, as the Next.js and Astro examples do. A made-up one then costs no extra request.",
  categoriesRenamed:
    "After you rename a category, posts keep the old name until you choose the new one and save them.",
  categoriesAddress: "Address of the categories",
  categoriesFields: "Each category in categories",

  picturesTitle: "Pictures",
  picturesBody:
    "Every picture address in an answer is complete, so use it as it is. It needs no key, because visitors' browsers load it, and it works as long as a published post uses the picture.",

  errorsTitle: "Errors",
  errorsBody:
    "Every error has the same shape: a code for your program and a message for you. Both 429 and 503 carry the header Retry-After with the seconds to wait.",

  copyTitle: "Keep a copy",
  copyBody:
    "Let your website keep each answer for a minute or longer, as in the Next.js example. Visitors then reach your website's copy and not the Studio.",
  copyMark:
    "Every answer has an ETag. Send it back as If-None-Match, and an unchanged answer comes as an empty 304.",
  copyLabel: "Ask only for changes",

  leavesTitle: "What leaves the Studio",
  sent: "Sent",
  sentList: [
    "Published posts of the key's app, as last saved",
    "Title, description, date, category, tags, search fields and schema markup",
    "The author's name, and the text and picture of who wrote something about themselves in Settings, only for sites with Author names switched on on Integrations",
    "The text, without scripts",
    "Pictures that a published post uses",
  ],
  neverSent: "Never sent",
  neverSentList: [
    "Drafts and unsaved changes",
    "Drafts, scheduled and deleted posts, or that they exist",
    "Email addresses, and anything about members who are not the author of a published post",
    "Review notes, history and social posts",
  ],

  limitsTitle: "Limits and protection",
  limits: (l: { wrongKeys: number; places: number; pictures: number }) =>
    [
      [
        "Connection",
        "A key can be created only when the Studio's address starts with https, so nobody on the way can read it. A Studio on your own computer is the exception.",
      ],
      ["Each key", "The requests a minute you chose. Then the answer is 429 with the seconds to wait."],
      [
        "Wrong keys",
        `After ${l.wrongKeys} in a quarter of an hour, the network address is refused for that time. A made-up key is turned away without asking the database.`,
      ],
      [
        "All websites together",
        `At most ${l.places} requests for posts and ${l.places} for pictures are worked on at the same moment, on database connections of their own. More get 503 at once, so writing and publishing in the Studio go on.`,
      ],
      [
        "Pictures",
        `${l.pictures} a minute for each network address. They need no key, because visitors' browsers load them. A picture can stay in a browser for up to a day after its post was hidden.`,
      ],
      [
        "Very large attacks",
        "No program on your server can stop a flood that fills the server's line. It has to be stopped before it arrives. Put Cloudflare or a similar service in front of the Studio.",
      ],
    ] as const,
  shield: "What to set there",
  shieldTitle: "A shield in front of the Studio",
  shieldList: [
    "Send the Studio's address through the service, and let your server accept traffic from that service only.",
    "Keep pictures there: everything under /api/content/v1/*/images/.",
    "Do not keep answers that carry a key.",
    "Limit /api/content/ to 1,000 requests a minute for each network address.",
    "Tell the Studio which header names the visitor's network address (CLIENT_IP_HEADER in the server's settings), so its own limits count the right one. Without that, limits for each network address are off and only the others work.",
  ],
  close: "Close",
} as const;

/** Stands in for the app while the Studio has none. */
export const NO_APP = "your-app";

export const envExample = (host: string): string =>
  `PRESSIZO_URL=${host}\nPRESSIZO_CONTENT_KEY=   # paste the key here`;

export const LANGUAGES = [
  { id: "next", label: "Next.js" },
  { id: "astro", label: "Astro" },
  { id: "curl", label: "curl" },
] as const;
export type Language = (typeof LANGUAGES)[number]["id"];

export const listRequest: Record<Language, (app: string) => string> = {
  next: (app) => `// app/blog/page.tsx, runs on the server only
const res = await fetch(
  \`\${process.env.PRESSIZO_URL}/api/content/v1/${app}/posts\`,
  {
    headers: { Authorization: \`Bearer \${process.env.PRESSIZO_CONTENT_KEY}\` },
    next: { revalidate: 60 }, // ask again after a minute at the earliest
  },
);
if (!res.ok) throw new Error(\`Posts: \${res.status}\`);
const { posts, nextCursor } = await res.json();`,
  astro: (app) => `---
// src/pages/blog/index.astro, runs on the server or at build time
const res = await fetch(
  \`\${import.meta.env.PRESSIZO_URL}/api/content/v1/${app}/posts\`,
  { headers: { Authorization: \`Bearer \${import.meta.env.PRESSIZO_CONTENT_KEY}\` } },
);
if (!res.ok) throw new Error(\`Posts: \${res.status}\`);
const { posts, nextCursor } = await res.json();
---`,
  curl: (app) => `curl -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" \\
  "$PRESSIZO_URL/api/content/v1/${app}/posts?limit=20"`,
};

export const postRequest: Record<Language, (app: string) => string> = {
  next: (app) => `// app/blog/[slug]/page.tsx, runs on the server only
const { slug } = await params;
const res = await fetch(
  \`\${process.env.PRESSIZO_URL}/api/content/v1/${app}/posts/\${slug}\`,
  {
    headers: { Authorization: \`Bearer \${process.env.PRESSIZO_CONTENT_KEY}\` },
    next: { revalidate: 60 },
  },
);
if (res.status === 404) notFound(); // from "next/navigation"
if (!res.ok) throw new Error(\`Post: \${res.status}\`);
const { post } = await res.json();`,
  astro: (app) => `---
// src/pages/blog/[slug].astro, runs on the server
const { slug } = Astro.params;
const res = await fetch(
  \`\${import.meta.env.PRESSIZO_URL}/api/content/v1/${app}/posts/\${slug}\`,
  { headers: { Authorization: \`Bearer \${import.meta.env.PRESSIZO_CONTENT_KEY}\` } },
);
if (res.status === 404) return new Response(null, { status: 404 });
if (!res.ok) throw new Error(\`Post: \${res.status}\`);
const { post } = await res.json();
---`,
  curl: (app) => `curl -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" \\
  "$PRESSIZO_URL/api/content/v1/${app}/posts/sync-stock"`,
};

export const categoriesRequest: Record<Language, (app: string) => string> = {
  next: (app) => `// app/blog/page.tsx, runs on the server only
async function read(path) {
  const res = await fetch(
    \`\${process.env.PRESSIZO_URL}/api/content/v1/${app}/\${path}\`,
    {
      headers: { Authorization: \`Bearer \${process.env.PRESSIZO_CONTENT_KEY}\` },
      next: { revalidate: 60 },
    },
  );
  if (!res.ok) throw new Error(\`\${path}: \${res.status}\`);
  return res.json();
}
const { categories } = await read("categories");

// Opened as /blog?category=Guides
const { category } = await searchParams;
const known = categories.find((c) => c.name === category);
const { posts } = await read(
  known ? \`posts?category=\${encodeURIComponent(known.name)}\` : "posts",
);`,
  astro: (app) => `---
// src/pages/blog/index.astro, runs on the server
async function read(path) {
  const res = await fetch(
    \`\${import.meta.env.PRESSIZO_URL}/api/content/v1/${app}/\${path}\`,
    { headers: { Authorization: \`Bearer \${import.meta.env.PRESSIZO_CONTENT_KEY}\` } },
  );
  if (!res.ok) throw new Error(\`\${path}: \${res.status}\`);
  return res.json();
}
const { categories } = await read("categories");

// Opened as /blog?category=Guides
const category = Astro.url.searchParams.get("category");
const known = categories.find((c) => c.name === category);
const { posts } = await read(
  known ? \`posts?category=\${encodeURIComponent(known.name)}\` : "posts",
);
---`,
  curl: (app) => `curl -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" \\
  "$PRESSIZO_URL/api/content/v1/${app}/categories"

# The posts of one of them
curl -G -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" \\
  --data-urlencode "category=Guides" \\
  "$PRESSIZO_URL/api/content/v1/${app}/posts"`,
};

export const unchangedRequest = (app: string): string =>
  `curl -i -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" \\
  -H "If-None-Match: $ETAG" \\
  "$PRESSIZO_URL/api/content/v1/${app}/posts"`;

const examplePost = (host: string, app: string) => ({
  id: "0f6c2c1e-7d1b-4c55-9a43-5b2f6f0f8a11",
  slug: "sync-stock",
  title: "Sync stock",
  description: "How stock stays in step.",
  date: "2027-01-10",
  updatedOn: null,
  updatedAt: "2027-01-10T08:00:00.000Z",
  cover: {
    url: `${host}/api/content/v1/${app}/images/stock-1a2b3c4d.webp`,
    alt: "Two shelves with the same boxes",
    width: 1600,
    height: 900,
  },
  author: null,
  authorBio: null,
  authorPicture: null,
  category: "Guides",
  tags: ["stock"],
  seoTitle: null,
  canonicalUrl: null,
});
const json = (value: unknown) => JSON.stringify(value, null, 2);

export const listAnswer = (host: string, app: string): string =>
  json({ posts: [examplePost(host, app)], nextCursor: null });

export const postAnswer = (host: string, app: string): string =>
  json({
    post: {
      ...examplePost(host, app),
      schema: null,
      markdown: "Count stock **once**, in one place.",
      html: "<p>Count stock <strong>once</strong>, in one place.</p>",
    },
  });

export const categoriesAnswer = (): string =>
  json({
    categories: [
      { name: "Guides", posts: 4 },
      { name: "News", posts: 2 },
    ],
  });

export const errorAnswer = (code: string, message: string): string => json({ error: { code, message } });
