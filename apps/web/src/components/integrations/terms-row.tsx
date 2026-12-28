import { TERM_KINDS, type AppTerm } from "@studio/core/apps/term-kinds";
import { buttonClasses } from "@studio/ui";
import { termsText as t } from "../../lib/terms-text";
import { AppLink } from "../shell/app-choice";

/** The last row of an app's card: how many categories and tags it has, and the way to the page that keeps them. */
export function TermsRow({
  app,
  canOpen,
}: {
  app: { slug: string; name: string; terms: AppTerm[] };
  canOpen: boolean;
}) {
  const counts = TERM_KINDS.map((kind) => t[kind].count(app.terms.filter((x) => x.kind === kind).length));
  return (
    <div className="flex min-h-tap items-center gap-3 border-t border-border px-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t.row}</p>
        <p className="text-xs text-text-2">{app.terms.length === 0 ? t.none : counts.join(", ")}</p>
      </div>
      {canOpen ? (
        <AppLink
          app={app.slug}
          href="/categories"
          scroll
          className={buttonClasses("default")}
          aria-label={t.openLabel(app.name)}
        >
          {t.open}
        </AppLink>
      ) : null}
    </div>
  );
}
