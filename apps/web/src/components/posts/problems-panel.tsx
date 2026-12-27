import type { Problem } from "@studio/core/blog/checks";
import { Button } from "@studio/ui";
import { useEditorWords } from "./editor-words";

/** What stops the post from going to GitHub, in the words a writer can act on. Each problem is named once. */
export function ProblemsPanel({
  problems,
  onUseSlug,
  disabled,
}: {
  problems: Problem[];
  /** `app` names the website the address is for; absent for the main one. */
  onUseSlug: (slug: string, app?: string) => void;
  disabled: boolean;
}) {
  const t = useEditorWords();
  if (problems.length === 0) {
    return (
      <p className="text-sm text-text-2" data-testid="problems-none">
        {t.problemsNone}
      </p>
    );
  }
  return (
    <section aria-labelledby="problems-title" className="grid gap-2" data-testid="problems">
      <h2 id="problems-title" className="text-md font-strong">
        {t.problemsTitle}
      </h2>
      <ul className="grid gap-2">
        {problems.map((p) => (
          <li
            key={`${p.code}|${p.app ?? ""}|${p.src ?? ""}`}
            className="flex flex-wrap items-center gap-2 text-sm text-crit"
          >
            <span className="[overflow-wrap:anywhere]">{p.message}</span>
            {p.suggestion ? (
              <Button type="button" disabled={disabled} onClick={() => onUseSlug(p.suggestion!, p.app)}>
                {t.useSlug(p.suggestion)}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
