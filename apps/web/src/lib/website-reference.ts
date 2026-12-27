import { WEBSITE_MESSAGES } from "@studio/core/website/guard";
import { LIMIT_MESSAGE } from "@studio/core/website/http";
import { websiteOpenApi } from "@studio/core/website/openapi";

/** What "Your website" says about the API, read from its own description, so the page cannot tell another story. */

export type FieldRow = { name: string; type: string; about: string; rule?: string; fields?: FieldRow[] };
export type ErrorRow = { status: number; code: string; message: string; about: string };
export type WebsiteReference = {
  query: FieldRow[];
  listed: FieldRow[];
  slug: FieldRow[];
  text: FieldRow[];
  categories: FieldRow[];
  errors: ErrorRow[];
};

type Schema = {
  type?: string;
  format?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  items?: Schema;
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
};
type Parameter = { name: string; in: string; required: boolean; description?: string; schema: Schema };

const typeOf = (s: Schema): string =>
  s.anyOf
    ? s.anyOf.map(typeOf).join(" or ")
    : s.items
      ? `list of ${typeOf(s.items)}s`
      : (s.format ?? s.type ?? "");

const fieldsOf = (properties: Record<string, Schema>): FieldRow[] =>
  Object.entries(properties).map(([name, s]) => {
    const inside = s.anyOf?.find((one) => one.properties)?.properties;
    return {
      name,
      type: typeOf(s),
      about: s.description ?? "",
      ...(inside ? { fields: fieldsOf(inside) } : {}),
    };
  });

const parameter = ({ name, required, description, schema: s }: Parameter): FieldRow => ({
  name,
  type: typeOf(s),
  about: description ?? "",
  rule: [
    required ? "required" : "optional",
    s.minimum === undefined ? "" : `${s.minimum} to ${s.maximum}`,
    s.default === undefined ? "" : `${String(s.default)} without it`,
  ]
    .filter(Boolean)
    .join(", "),
});

const ERRORS: ErrorRow[] = [
  {
    status: 400,
    code: "invalid_input",
    message: LIMIT_MESSAGE,
    about: "limit, cursor or category is wrong. The message says which.",
  },
  {
    status: 401,
    code: "wrong_key",
    message: WEBSITE_MESSAGES.key,
    about: "Check PRESSIZO_CONTENT_KEY. If the key was ended, an Owner makes a new one.",
  },
  {
    status: 404,
    code: "not_found",
    message: WEBSITE_MESSAGES.notFound,
    about: "Show your page for a missing post. A hidden post answers the same as one that never existed.",
  },
  {
    status: 405,
    code: "method_not_allowed",
    message: WEBSITE_MESSAGES.method,
    about: "Ask with GET or HEAD.",
  },
  {
    status: 429,
    code: "rate_limited",
    message: WEBSITE_MESSAGES.keyLimit,
    about: "Wait, and keep each answer longer.",
  },
  {
    status: 503,
    code: "paused",
    message: WEBSITE_MESSAGES.paused,
    about: "Show your copy. An Owner paused website access and can resume it.",
  },
  {
    status: 503,
    code: "busy, slow or unavailable",
    message: WEBSITE_MESSAGES.busy,
    about: "Show your copy and ask again in a few seconds.",
  },
];

export function websiteReference(): WebsiteReference {
  const { paths, components } = websiteOpenApi("");
  const inPlace = (all: readonly object[], place: string) =>
    (all as Parameter[]).filter((p) => p.in === place && p.name !== "app").map(parameter);
  const schemas = components.schemas as unknown as Record<string, { properties: Record<string, Schema> }>;
  const listed = fieldsOf(schemas.ListedPost!.properties);
  return {
    query: inPlace(paths["/{app}/posts"].get.parameters, "query"),
    listed,
    slug: inPlace(paths["/{app}/posts/{slug}"].get.parameters, "path"),
    text: fieldsOf(schemas.Post!.properties).filter((f) => !listed.some((l) => l.name === f.name)),
    categories: fieldsOf(schemas.Category!.properties),
    errors: ERRORS,
  };
}
