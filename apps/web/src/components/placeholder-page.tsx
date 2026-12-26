import { DeniedState, messages } from "@studio/ui";
import { PageHeader } from "./page-header";
import { guardPage } from "../lib/guard";
import type { NavItem } from "../lib/nav";

/** An honest page for a feature that a later task builds. It says what is missing and which task builds it. */
export async function PlaceholderPage({ item }: { item: NavItem }) {
  const guard = await guardPage(item.anyOf, item.href);
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={item.label} />
        <DeniedState what={`the ${item.label} page`} permission={guard.missing} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={item.label} />
      <section
        aria-labelledby="not-built"
        className="grid justify-items-center gap-2 rounded-lg bg-surface px-4 py-10 text-center shadow-card"
      >
        <h2 id="not-built" className="text-md font-strong">
          {messages.notBuilt.title}
        </h2>
        <p className="max-w-[46ch] text-text-2">
          {messages.notBuilt.body(item.summary, item.label, item.builtIn ?? "")}
        </p>
      </section>
    </>
  );
}
