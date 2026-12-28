"use client";

import { Field, selectClass } from "@studio/ui";
import { termsText as t } from "../../lib/terms-text";
import { useAppChoice } from "../shell/app-choice";

/** Whose list the page shows. It is the choice of the app switcher too, so both always say the same. */
export function WebsiteChoice({
  apps,
  value,
  href,
}: {
  apps: { slug: string; name: string }[];
  value: string;
  href: string;
}) {
  const { choose } = useAppChoice();
  return (
    <div className="w-full max-w-72">
      <Field id="terms-website" label={t.website}>
        <select className={selectClass} value={value} onChange={(e) => choose(e.target.value, href)}>
          {apps.map((a) => (
            <option key={a.slug} value={a.slug}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}
