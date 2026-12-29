import type { Found } from "@studio/core/search/search";
import { apiCall, type ApiAnswer, type ApiCall } from "./api-call";
import { docsText } from "./docs-text";

export type DocAnswer<T> = ApiAnswer<T>;

/** One call to the routes of Docs. */
export const docCall = <T = Record<string, unknown>>(
  path: string,
  csrfToken: string,
  options: ApiCall = {},
): Promise<DocAnswer<T>> => apiCall<T>(`/api/marketing/docs${path}`, csrfToken, options, docsText.failed);

/** What a doc can hold as a live post. The search finds docs, projects and tasks too. */
export const isPost = (found: Found) => found.kind === "blog" || found.kind === "social";
