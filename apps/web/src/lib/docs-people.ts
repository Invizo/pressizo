import type { DocPerson } from "@studio/core/docs/people";
import { docCall } from "./docs-api";

let people: Promise<DocPerson[]> | null = null;

/** Everybody who can be named in a doc or a table. Asked once, however many lists show them. */
export function docPeopleOnce(csrfToken: string): Promise<DocPerson[]> {
  people ??= docCall<{ people: DocPerson[] }>("/people", csrfToken).then((answer) => {
    if (answer.ok) return answer.data.people;
    people = null;
    return [];
  });
  return people;
}
