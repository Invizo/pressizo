import { apiCall, type ApiCall } from "./api-call";
import { workText } from "./work-text";

/** One call to the routes of projects and tasks. */
export const workCall = <T = Record<string, unknown>>(
  path: string,
  csrfToken: string,
  options: ApiCall = {},
) => apiCall<T>(`/api/work/${path}`, csrfToken, options, workText.failed);
